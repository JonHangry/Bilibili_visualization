// == Bili-Ratio-Badge-Injector.js ==

// API和设置相关的常量
const API_URL = 'https://api.bilibili.com/x/web-interface/view/detail';
const SETTING_KEYS = ['KeyForIsDebug'];

// 默认设置
let isDebug = false;

// 从Chrome存储中加载设置
chrome.storage.sync.get(SETTING_KEYS, function (result) {
    isDebug = !!result.KeyForIsDebug;
});

/**
 * 调试日志输出函数
 * @param {...any} msgs - 要输出到控制台的消息
 */
function myDebug(...msgs) {
    if (isDebug) {
        console.log('[Bili-Ratio-Badge]', ...msgs);
    }
}

/**
 * 根据投币比返回角标的样式 (背景色和文字颜色)
 * ratio 越小，颜色越“热”(偏红)。
 * @param {number} ratio - 播放/硬币比
 * @returns {{backgroundColor: string, color: string}} 包含样式属性的对象
 */
function getBadgeStyleByRatio(ratio) {
    let backgroundColor;
    let color = '#FFFFFF'; // 默认文字颜色为白色

    if (ratio <= 20) {
        backgroundColor = '#E53935'; // 鲜艳的红色 (神作)
    } else if (ratio <= 60) {
        backgroundColor = '#FB8C00'; // 亮橙色 (精品)
    } else if (ratio <= 100) {
        backgroundColor = '#FDD835'; // 琥珀黄 (推荐)
        color = '#424242'; // 黄色背景配深色文字更清晰
    } else if (ratio <= 200) {
        backgroundColor = '#43A047'; // 绿色 (还行)
    } else {
        backgroundColor = 'rgba(0, 0, 0, 0.7)'; // 默认深灰色 (普通)
    }

    return { backgroundColor, color };
}


/**
 * 调用Bilibili API获取视频详细信息
 * @param {string} bvid - 视频的BV号
 * @returns {Promise<object|null>} 包含视频信息的对象，或在失败时返回null
 */
async function callVideoAPI(bvid) {
    if (!bvid) return null;

    try {
        // 1. 从存储中异步获取WBI签名密钥
        const wbiKeys = await new Promise((resolve, reject) => {
            chrome.storage.sync.get(['wbi_keys'], (result) => {
                if (chrome.runtime.lastError) {
                    return reject(chrome.runtime.lastError);
                }
                resolve(result.wbi_keys);
            });
        });

        if (!wbiKeys || !wbiKeys.img_key || !wbiKeys.sub_key) {
            throw new Error('WBI 密钥未找到，请确保已获取。');
        }

        // 2. 为参数进行 WBI 签名
        const signedParams = encWbi({ bvid }, wbiKeys.img_key, wbiKeys.sub_key);
        const requestURL = `${API_URL}?${signedParams}`;

        // 3. 发送网络请求
        const response = await fetch(requestURL, {
            method: 'GET',
            credentials: 'include', // 必须包含此项以携带SESSDATA等cookie
        });

        if (!response.ok) {
            throw new Error(`API 请求失败，状态码: ${response.status}`);
        }

        const videoInfo = await response.json();

        // 4. 检查返回的数据是否有效
        if (videoInfo.code !== 0 || !videoInfo.data || !videoInfo.data.View) {
            throw new Error(`API返回数据无效: ${videoInfo.message || '未知错误'}`);
        }

        // 5. 提取并返回所需的数据
        const { view, coin } = videoInfo.data.View.stat;
        return { viewCount: view, coinCount: coin };

    } catch (error) {
        console.error('API调用或处理过程中发生错误:', error);
        return null;
    }
}

/**
 * 在指定的视频卡片元素上创建并插入角标
 * @param {HTMLElement} videoCard - 视频卡片的DOM元素
 */
async function addRatioBadge(videoCard) {
    // 检查是否已添加角标，防止重复处理
    if (videoCard.dataset.ratioBadgeAdded === 'true') {
        return;
    }
    // 标记为已处理
    videoCard.dataset.ratioBadgeAdded = 'true';

    const bvid = videoCard.getAttribute("bliVideoInfo-videoId");
    if (!bvid) return;

    myDebug('正在为视频处理角标:', bvid);

    const videoData = await callVideoAPI(bvid);

    if (videoData && videoData.viewCount && videoData.coinCount > 0) {
        const ratio = Math.floor(videoData.viewCount / videoData.coinCount);

        // *** 新增：根据ratio获取颜色 ***
        const badgeStyle = getBadgeStyleByRatio(ratio);

        // 创建角标元素
        const badge = document.createElement('div');
        badge.className = 'bili-ratio-badge';
        badge.textContent = `1:${ratio}`;

        // 为角标添加样式
        Object.assign(badge.style, {
            position: 'absolute',
            top: '8px',
            right: '8px',
            zIndex: '10',
            padding: '2px 6px',
            backgroundColor: badgeStyle.backgroundColor, // 应用动态背景色
            color: badgeStyle.color,                   // 应用动态文字颜色
            fontSize: '12px',
            borderRadius: '4px',
            fontWeight: 'bold',
            pointerEvents: 'none' // 确保角标不会干扰鼠标事件
        });

        // 将角标插入到视频卡片中
        videoCard.style.position = 'relative'; // 父元素必须是relative才能正确定位
        videoCard.appendChild(badge);
        myDebug(`成功为 ${bvid} 添加角标，投币比为 1:${ratio}`);
    } else {
        myDebug('未能获取视频数据或硬币数为0，跳过:', bvid);
    }
}

/**
 * 查找并处理页面上所有未添加角标的视频卡片
 */
function processAllVideoCards() {
    const videoCards = document.querySelectorAll('[bliVideoInfo-videoId]:not([data-ratio-badge-added="true"])');
    if (videoCards.length > 0) {
        myDebug(`发现 ${videoCards.length} 个新的视频卡片，开始处理...`);
        videoCards.forEach(addRatioBadge);
    }
}

/**
 * 注入标记脚本，这个脚本负责在B站的视频卡片上添加 `bliVideoInfo-videoId` 属性
 */
function injectMarkerScript() {
    const s = document.createElement('script');
    s.src = chrome.runtime.getURL('scripts/markScript.js');
    s.onload = function () {
        this.remove();
        // 标记脚本加载后，立即执行一次视频处理
        processAllVideoCards();
    };
    (document.head || document.documentElement).appendChild(s);
    myDebug('标记脚本 (markScript.js) 已注入。');
}


// --- 主程序入口 ---

window.addEventListener("load", function () {
    myDebug("页面加载完成，插件启动。");

    // 1. 注入标记脚本，它会为视频卡片添加识别属性
    injectMarkerScript();

    // 2. 创建一个MutationObserver来监听DOM变化 (例如，用户滚动页面加载了新视频)
    const observer = new MutationObserver((mutations) => {
        // 优化：使用防抖，避免短时间内频繁触发
        let debounceTimer;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            // 检查是否有新节点添加
            const hasNewNodes = mutations.some(mutation => mutation.addedNodes.length > 0);
            if (hasNewNodes) {
                myDebug('检测到DOM变化，重新扫描视频卡片...');
                processAllVideoCards();
            }
        }, 500); // 500ms的延迟，可以根据实际情况调整
    });

    // 3. 启动Observer，监听整个文档的子节点变化
    observer.observe(document.body, {
        childList: true,
        subtree: true
    });

    // 4. 监听来自popup.html的设置更改消息
    chrome.runtime.onMessage.addListener(function (request) {
        if (request.isDebug !== undefined) {
            isDebug = request.isDebug;
            console.log(`调试模式已${isDebug ? '开启' : '关闭'}`);
            chrome.storage.sync.set({ KeyForIsDebug: isDebug });
        }
    });
});
