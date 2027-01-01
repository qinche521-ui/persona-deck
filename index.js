```javascript
/**
 * Persona Deck (人设卡带机) - SillyTavern Third-Party Extension
 * 架构：多底模 (Base Profile) + 通用身份卡带 (Identity Cartridge) + 隐藏马甲暗线约束
 */

(function () {
    'use strict';

    const EXTENSION_KEY = 'persona_deck';
    const STORAGE_KEY = 'persona_deck_store_v1';
    const PROMPT_KEY = 'persona_deck_active_prompt';

    const THEME_PRESETS = {
        mint: { label: '抹茶绿', accent: '#4ade80', swatch: 'linear-gradient(135deg, #bbf7d0, #22c55e)' },
        butter: { label: '奶油黄', accent: '#facc15', swatch: 'linear-gradient(135deg, #fef08a, #eab308)' },
        sky: { label: '晴空蓝', accent: '#60a5fa', swatch: 'linear-gradient(135deg, #bfdbfe, #3b82f6)' },
        sakura: { label: '樱花粉', accent: '#f472b6', swatch: 'linear-gradient(135deg, #fbcfe8, #ec4899)' },
        lavender: { label: '香芋紫', accent: '#a855f7', swatch: 'linear-gradient(135deg, #e9d5ff, #9333ea)' },
        peach: { label: '蜜桃橘', accent: '#fb923c', swatch: 'linear-gradient(135deg, #fed7aa, #f97316)' },
    };

    /** 生成唯一 ID */
    function uid(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    }

    /** 默认初始化示例数据（首次使用时立即呈现高颜值堆叠卡效果） */
    function createDefaultState() {
        const base1Id = uid('base');
        const cart1Id = uid('cart');
        const cart2Id = uid('cart');
        const cart3Id = uid('cart');

        return {
            version: 1,
            useNativeView: false,
            activeBaseId: base1Id,
            insertedCartridgeId: cart1Id,
            deckTopIndex: 0,
            bases: [
                {
                    id: base1Id,
                    avatar: '',
                    name: '林栖',
                    gender: '女',
                    age: '21',
                    birthday: '10月14日',
                    appearance: '黑茶色微卷长发，琥珀色眼眸，左眼角有一颗极淡的泪痣，偏爱宽松针织衫与银质细链。',
                    personality: '外冷内软，观察力敏锐，习惯用轻松的玩笑化解尴尬，对在意的人护短且极有耐心。',
                    likesDislikes: '喜欢：雨天热拿铁、旧书店、猫薄荷香气；雷点：居高临下的说教、背叛与敷衍。',
                    habits: '思考时会下意识轻转无名指上的素圈戒指，紧张时语速会变慢。',
                },
            ],
            cartridges: [
                {
                    id: cart1Id,
                    title: '寄宿美术生',
                    theme: 'mint',
                    tags: ['温柔慢热', '寄宿日常'],
                    background: '就读于市立美院油画系大三，因老宅翻修暂时借住在长辈安排的公寓里，靠接插画约稿维持日常开销。',
                    relationship: '与角色是刚搬来不久的合租室友，彼此还保持着礼貌试探的距离。',
                    extra: '随身背着一只沾了点颜料的帆布画袋，晚归时常常带着颜料与松节油的淡淡气息。',
                    secretContent: '其实并非普通穷学生，而是知名匿名概念画师“K”，且曾悄悄用画作帮过角色度过低谷，但不想暴露真实身份。',
                    secretRevealed: false,
                },
                {
                    id: cart2Id,
                    title: '跨国财团特助',
                    theme: 'butter',
                    tags: ['冷静干练', '职场博弈'],
                    background: '海外名校金融硕士归国，现担任集团核心项目组特别助理，手握多份机密评估报告。',
                    relationship: '与角色是竞争对手兼不得不临时合作的商业伙伴，表面客套实则互相提防。',
                    extra: '手机永远保持静音震动，习惯在会议间隙喝冰美式。',
                    secretContent: '暗中受董事会秘密委托调查集团内部资金漏洞，接近角色最初带有试探目的。',
                    secretRevealed: false,
                },
                {
                    id: cart3Id,
                    title: '旧城古董修复师',
                    theme: 'sky',
                    tags: ['神秘沉静', '都市怪谈'],
                    background: '在老城区深巷经营一家只接预约的钟表与古籍修复铺，熟悉许多不为人知的旧日秘闻。',
                    relationship: '角色带着一件无法解释的旧物上门求助，由此与我产生交集。',
                    extra: '工作台常年亮着暖黄色台灯，店里养着一只异瞳黑猫。',
                    secretContent: '拥有能够听见旧物残留记忆碎片的特殊体质，但对外只声称自己是普通匠人。',
                    secretRevealed: false,
                },
            ],
        };
    }

    /** 全局状态 */
    let state = null;
    let isMounted = false;
    let dragState = null;

    /** 获取 SillyTavern 上下文（安全兼容不同版本） */
    function getSTContext() {
        try {
            if (typeof window.SillyTavern !== 'undefined' && typeof window.SillyTavern.getContext === 'function') {
                return window.SillyTavern.getContext();
            }
        } catch (err) {
            console.warn('[Persona Deck] getContext failed:', err);
        }
        return null;
    }

    /** 加载数据（优先从 SillyTavern extensionSettings 读取，其次 localStorage） */
    function loadState() {
        let loaded = null;
        const ctx = getSTContext();

        if (ctx && ctx.extensionSettings && ctx.extensionSettings[EXTENSION_KEY]) {
            loaded = ctx.extensionSettings[EXTENSION_KEY];
        }

        if (!loaded) {
            try {
                const raw = localStorage.getItem(STORAGE_KEY);
                if (raw) {
                    loaded = JSON.parse(raw);
                }
            } catch (err) {
                console.warn('[Persona Deck] localStorage parse error:', err);
            }
        }

        const defaults = createDefaultState();
        if (!loaded || typeof loaded !== 'object') {
            state = defaults;
        } else {
            state = {
                ...defaults,
                ...loaded,
                bases: Array.isArray(loaded.bases) && loaded.bases.length > 0 ? loaded.bases : defaults.bases,
                cartridges: Array.isArray(loaded.cartridges) ? loaded.cartridges : defaults.cartridges,
            };
        }

        // 校验当前激活底模与卡带引用有效性
        if (!state.bases.some((b) => b.id === state.activeBaseId)) {
            state.activeBaseId = state.bases[0] ? state.bases[0].id : null;
        }
        if (state.insertedCartridgeId && !state.cartridges.some((c) => c.id === state.insertedCartridgeId)) {
            state.insertedCartridgeId = null;
        }
        if (state.deckTopIndex >= state.cartridges.length) {
            state.deckTopIndex = 0;
        }
    }

    /** 持久化保存并同步提示词注入 */
    function saveState() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (err) {
            console.warn('[Persona Deck] localStorage save failed:', err);
        }

        const ctx = getSTContext();
        if (ctx && ctx.extensionSettings) {
            ctx.extensionSettings[EXTENSION_KEY] = JSON.parse(JSON.stringify(state));
            if (typeof ctx.saveSettingsDebounced === 'function') {
                ctx.saveSettingsDebounced();
            }
        }

        syncPromptToSillyTavern();
    }

    /** 获取当前激活底模 */
    function getActiveBase() {
        return state.bases.find((b) => b.id === state.activeBaseId) || state.bases[0] || null;
    }

    /** 获取当前已插入的身份卡带 */
    function getInsertedCartridge() {
        if (!state.insertedCartridgeId) return null;
        return state.cartridges.find((c) => c.id === state.insertedCartridgeId) || null;
    }

    /** 拼接结构化 User Persona 提示词 */
    function buildInjectedPrompt() {
        const base = getActiveBase();
        const cart = getInsertedCartridge();

        if (!base && !cart) {
            return '';
        }

        const lines = [];
        lines.push('【用户角色档案 / User Persona】');

        if (base) {
            const basicMeta = [];
            if (base.name) basicMeta.push(`姓名：${base.name}`);
            if (base.gender) basicMeta.push(`性别：${base.gender}`);
            if (base.age) basicMeta.push(`年龄：${base.age}`);
            if (base.birthday) basicMeta.push(`生日：${base.birthday}`);

            if (basicMeta.length > 0) {
                lines.push(`- 基础信息：${basicMeta.join(' | ')}`);
            }
            if (base.appearance) lines.push(`- 外貌特征：${base.appearance}`);
            if (base.personality) lines.push(`- 核心性格：${base.personality}`);
            if (base.likesDislikes) lines.push(`- 喜好与雷点：${base.likesDislikes}`);
            if (base.habits) lines.push(`- 固定小习惯：${base.habits}`);
        }

        if (cart) {
            lines.push('');
            lines.push(`【当前世界观身份 / Identity Cartridge：${cart.title || '未命名身份'}】`);
            if (Array.isArray(cart.tags) && cart.tags.length > 0) {
                lines.push(`- 身份标签：${cart.tags.join('、')}`);
            }
            if (cart.background) lines.push(`- 家庭与身份背景：${cart.background}`);
            if (cart.relationship) lines.push(`- 与角色的初始关系：${cart.relationship}`);
            if (cart.extra) lines.push(`- 其他补充设定：${cart.extra}`);

            if (cart.secretContent && cart.secretContent.trim()) {
                lines.push('');
                if (!cart.secretRevealed) {
                    lines.push('<secret_persona_constraint>');
                    lines.push('【绝密暗线设定 / 未掉马（仅限AI系统后台知晓）】');
                    lines.push('严格执行规则：以下内容为用户角色的隐藏马甲/暗线真相，当前状态为「未掉马」。在剧情中用户主动坦白或通过合理线索正式揭穿之前，任何NPC/角色都绝对不可知晓此事、绝对不可读心、绝对不可在对话、旁白或心理描写中提前点破或表现出已获知该秘密。');
                    lines.push(`暗线内容：${cart.secretContent.trim()}`);
                    lines.push('</secret_persona_constraint>');
                } else {
                    lines.push('【已公开设定 / 明牌身份】');
                    lines.push(`该隐藏身份已在剧情中正式公开，角色可以正常知晓并围绕其展开互动：${cart.secretContent.trim()}`);
                }
            }
        }

        return lines.join('\n').trim();
    }

    /** 将拼接后的提示词注入 SillyTavern 上下文 */
    function syncPromptToSillyTavern() {
        const ctx = getSTContext();
        if (!ctx || typeof ctx.setExtensionPrompt !== 'function') {
            return;
        }

        const promptText = buildInjectedPrompt();
        const promptType =
            ctx.extension_prompt_types && typeof ctx.extension_prompt_types.IN_PROMPT !== 'undefined'
                ? ctx.extension_prompt_types.IN_PROMPT
                : 0;
        const promptRole =
            ctx.extension_prompt_roles && typeof ctx.extension_prompt_roles.SYSTEM !== 'undefined'
                ? ctx.extension_prompt_roles.SYSTEM
                : 0;

        try {
            ctx.setExtensionPrompt(PROMPT_KEY, promptText, promptType, 0, false, promptRole);
        } catch (err) {
            console.warn('[Persona Deck] setExtensionPrompt error:', err);
        }
    }

    /** 轻提示 Toast */
    function showToast(message) {
        let toast = document.querySelector('.pd-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.className = 'pd-toast';
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        toast.classList.remove('pd-toast-show');
        void toast.offsetWidth;
        toast.classList.add('pd-toast-show');

        clearTimeout(toast._timer);
        toast._timer = setTimeout(() => {
            toast.classList.remove('pd-toast-show');
        }, 2200);
    }

    /** HTML 转义 */
    function esc(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    /** 图片压缩为轻量 DataURL，避免持久化超限 */
    function compressAvatarFile(file, maxSize = 256) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let width = img.width;
                    let height = img.height;
                    if (width > height) {
                        if (width > maxSize) {
                            height = Math.round((height * maxSize) / width);
                            width = maxSize;
                        }
                    } else {
                        if (height > maxSize) {
                            width = Math.round((width * maxSize) / height);
                            height = maxSize;
                        }
                    }
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
                    resolve(canvas.toDataURL('image/jpeg', 0.82));
                };
                img.onerror = reject;
                img.src = e.target.result;
            };
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
    }

    /** 查找 SillyTavern 原生 User Persona 面板容器 */
    function findPersonaPanel() {
        return (
            document.getElementById('PersonaManagement') ||
            document.getElementById('persona-management-block') ||
            document.querySelector('[data-drawer="PersonaManagement"]')
        );
    }

    /** 切换原生面板 / 插件视图 */
    function applyViewMode(panel) {
        const root = document.getElementById('persona-deck-root');
        const toggleBtn = document.getElementById('pd-toggle-native-btn');
        if (!panel || !root) return;

        Array.from(panel.children).forEach((child) => {
            if (child.id === 'persona-deck-switchbar' || child.id === 'persona-deck-root') {
                return;
            }
            if (state.useNativeView) {
                child.classList.remove('pd-native-hidden');
            } else {
                child.classList.add('pd-native-hidden');
            }
        });

        root.style.display = state.useNativeView ? 'none' : 'block';
        if (toggleBtn) {
            toggleBtn.innerHTML = state.useNativeView ? '🃏 返回卡带机' : '⇄ 切换原生面板';
        }
    }

    /** 挂载到原生 User Persona 面板 */
    function mountPersonaDeck() {
        const panel = findPersonaPanel();
        if (!panel) return false;

        if (document.getElementById('persona-deck-root')) {
            applyViewMode(panel);
            return true;
        }

        // 1. 顶部切换条
        const switchbar = document.createElement('div');
        switchbar.id = 'persona-deck-switchbar';
        switchbar.innerHTML = `
            <div class="pd-switchbar-brand">
                <span class="pd-brand-dot"></span>
                <span class="pd-brand-title">Persona Deck · 人设卡带机</span>
            </div>
            <div class="pd-switchbar-actions">
                <button type="button" class="pd-top-btn pd-icon-only" id="pd-preview-prompt-btn" title="查看当前注入提示词">👁 预览</button>
                <button type="button" class="pd-top-btn" id="pd-toggle-native-btn">⇄ 切换原生面板</button>
            </div>
        `;

        // 2. 插件主容器
        const root = document.createElement('div');
        root.id = 'persona-deck-root';

        panel.insertBefore(root, panel.firstChild);
        panel.insertBefore(switchbar, root);

        document.getElementById('pd-toggle-native-btn').addEventListener('click', () => {
            state.useNativeView = !state.useNativeView;
            saveState();
            applyViewMode(panel);
        });

        document.getElementById('pd-preview-prompt-btn').addEventListener('click', () => {
            openPromptPreviewModal();
        });

        applyViewMode(panel);
        renderAll();
        isMounted = true;
        return true;
    }

    /** 渲染完整插件界面 */
    function renderAll() {
        const root = document.getElementById('persona-deck-root');
        if (!root) return;

        const activeBase = getActiveBase();
        const insertedCart = getInsertedCartridge();
        const themeObj = insertedCart ? THEME_PRESETS[insertedCart.theme] || THEME_PRESETS.mint : THEME_PRESETS.mint;
        root.style.setProperty('--pd-accent-glow', themeObj.accent);

        root.innerHTML = `
            ${renderBaseSection(activeBase, insertedCart)}
            ${renderCartridgeDeckSection(insertedCart)}
            ${renderFooterBar()}
        `;

        bindBaseEvents();
        bindDeckEvents();
        bindFooterEvents();
    }

    /** 渲染上半区：底模身份证 / 学生证 */
    function renderBaseSection(base, insertedCart) {
        const baseIndex = base ? state.bases.findIndex((b) => b.id === base.id) : 0;
        const serialNum = `PD-${String(baseIndex + 1).padStart(3, '0')}`;
        const canSwitch = state.bases.length > 1;

        let dockHtml = '';
        if (insertedCart) {
            const hasSecret = Boolean(insertedCart.secretContent && insertedCart.secretContent.trim());
            const secretBtnHtml = hasSecret
                ? `<button type="button" class="pd-secret-quick-toggle ${
                      insertedCart.secretRevealed ? 'pd-revealed-mode' : 'pd-hidden-mode'
                  }" id="pd-dock-secret-toggle" title="点击一键切换马甲状态">
                      ${insertedCart.secretRevealed ? '🔓 已公开' : '🔒 未掉马'}
                   </button>`
                : '';

            dockHtml = `
                <div class="pd-id-dock pd-has-cartridge" id="pd-id-dock">
                    <div class="pd-dock-left">
                        <span class="pd-dock-led"></span>
                        <span class="pd-dock-text">已插卡：${esc(insertedCart.title)}</span>
                    </div>
                    <div class="pd-dock-right">
                        ${secretBtnHtml}
                        <button type="button" class="pd-eject-btn" id="pd-dock-eject-btn" title="弹出当前卡带">×</button>
                    </div>
                </div>
            `;
        } else {
            dockHtml = `
                <div class="pd-id-dock" id="pd-id-dock">
                    <div class="pd-dock-left">
                        <span class="pd-dock-led"></span>
                        <span class="pd-dock-empty-text">卡槽空闲 · 请从下方选择一张身份卡带插入</span>
                    </div>
                </div>
            `;
        }

        const avatarHtml =
            base && base.avatar
                ? `<img src="${esc(base.avatar)}" alt="${esc(base.name)}" />`
                : `<span class="pd-id-avatar-placeholder">${esc((base && base.name ? base.name : 'U').slice(0, 1))}</span>`;

        const metaPills = [];
        if (base && base.gender) metaPills.push(`<span class="pd-meta-pill">${esc(base.gender)}</span>`);
        if (base && base.age) metaPills.push(`<span class="pd-meta-pill">${esc(base.age)}岁</span>`);
        if (base && base.birthday) metaPills.push(`<span class="pd-meta-pill">🎂 ${esc(base.birthday)}</span>`);

        const traitPreview = base
            ? [base.personality, base.appearance, base.habits].filter(Boolean).join(' · ') || '点击右上角编辑底模详细档案'
            : '暂无底模，请新建底模';

        return `
            <div class="pd-section-header">
                <span class="pd-section-label">🪪 底模主机 · Base Profile</span>
                <div class="pd-section-tools">
                    <button type="button" class="pd-mini-pill-btn pd-primary" id="pd-add-base-btn">＋ 新建底模</button>
                </div>
            </div>

            <div class="pd-id-stage">
                <button type="button" class="pd-nav-arrow" id="pd-base-prev-btn" ${canSwitch ? '' : 'disabled'} title="上一个底模">‹</button>

                <div class="pd-id-card" id="pd-id-card">
                    <div class="pd-id-header">
                        <div class="pd-id-badge-group">
                            <span class="pd-id-chip-tag">PERSONA ID</span>
                            <span class="pd-id-serial">${serialNum}</span>
                        </div>
                        <div class="pd-id-header-actions">
                            <button type="button" class="pd-id-icon-btn" id="pd-edit-base-btn" title="编辑底模">✎</button>
                            <button type="button" class="pd-id-icon-btn pd-danger" id="pd-del-base-btn" title="删除底模">🗑</button>
                        </div>
                    </div>

                    <div class="pd-id-body">
                        <div class="pd-id-avatar-wrap" id="pd-id-avatar-trigger" title="点击编辑底模与头像">
                            ${avatarHtml}
                        </div>
                        <div class="pd-id-info">
                            <div class="pd-id-name-row">
                                <span class="pd-id-name">${esc(base ? base.name : '未命名底模')}</span>
                                <span class="pd-id-counter">${baseIndex + 1} / ${state.bases.length}</span>
                            </div>
                            <div class="pd-id-meta-pills">
                                ${metaPills.join('') || '<span class="pd-meta-pill">点击编辑补充信息</span>'}
                            </div>
                            <div class="pd-id-traits">${esc(traitPreview)}</div>
                        </div>
                    </div>

                    ${dockHtml}
                </div>

                <button type="button" class="pd-nav-arrow" id="pd-base-next-btn" ${canSwitch ? '' : 'disabled'} title="下一个底模">›</button>
            </div>
        `;
    }

    /** 渲染下半区：堆叠身份卡带选卡区 */
    function renderCartridgeDeckSection(insertedCart) {
        const count = state.cartridges.length;

        if (count === 0) {
            return `
                <div class="pd-section-header">
                    <span class="pd-section-label">🎮 身份卡带库 · Identity Deck</span>
                    <div class="pd-section-tools">
                        <button type="button" class="pd-mini-pill-btn pd-primary" id="pd-add-cart-btn">＋ 新建卡带</button>
                    </div>
                </div>
                <div class="pd-deck-wrapper">
                    <div class="pd-empty-deck">
                        <div style="font-size:32px;">🃏</div>
                        <div style="font-weight:700; color:#18181b;">还没有身份卡带</div>
                        <div style="font-size:12px;">创建全局通用的身份卡带，任意底模皆可自由插卡搭配</div>
                        <button type="button" class="pd-btn-primary" id="pd-empty-add-cart-btn">＋ 创建第一张卡带</button>
                    </div>
                </div>
            `;
        }

        // 构建堆叠顺序（从 deckTopIndex 开始循环排列）
        const orderedCards = [];
        for (let offset = 0; offset < count; offset++) {
            const realIndex = (state.deckTopIndex + offset) % count;
            orderedCards.push({
                cart: state.cartridges[realIndex],
                stackPos: offset < 3 ? offset : 3,
                realIndex,
            });
        }

        const cardsHtml = orderedCards
            .map(({ cart, stackPos }) => {
                const isInserted = insertedCart && insertedCart.id === cart.id;
                const themeKey = THEME_PRESETS[cart.theme] ? cart.theme : 'mint';
                const tags = Array.isArray(cart.tags) ? cart.tags : [];
                const tagLeft = tags[0] || '通用身份';
                const tagRight = tags[1] || '自由插卡';
                const hasSecret = Boolean(cart.secretContent && cart.secretContent.trim());

                const secretChipHtml = hasSecret
                    ? `<span class="pd-secret-chip ${cart.secretRevealed ? 'pd-public' : ''}">
                           ${cart.secretRevealed ? '🔓 明牌' : '🔒 未掉马'}
                       </span>`
                    : '';

                return `
                    <div class="pd-cartridge-card pd-theme-${themeKey}"
                         data-cart-id="${esc(cart.id)}"
                         data-stack-pos="${stackPos}">
                        <div class="pd-card-visual">
                            <div class="pd-card-visual-top">
                                <span class="pd-status-pill ${isInserted ? 'pd-is-active' : ''}">
                                    <span class="pd-status-dot"></span>
                                    ${isInserted ? 'Active now' : 'Standby'}
                                </span>
                                <button type="button" class="pd-card-more-btn" data-action="edit-cart" data-cart-id="${esc(cart.id)}" title="编辑此卡带">•••</button>
                            </div>

                            <div class="pd-orb-stage">
                                <span class="pd-float-sparkle">✦</span>
                                <span class="pd-float-tag pd-tag-left">✦ ${esc(tagLeft)}</span>
                                <div class="pd-orb-core">
                                    <div class="pd-orb-face">
                                        <div class="pd-orb-eyes">
                                            <span class="pd-orb-eye"></span>
                                            <span class="pd-orb-eye"></span>
                                        </div>
                                        <div class="pd-orb-smile"></div>
                                    </div>
                                </div>
                                <span class="pd-float-tag pd-tag-right">〰 ${esc(tagRight)}</span>
                            </div>

                            <div class="pd-card-visual-bottom">
                                ${secretChipHtml}
                                <span class="pd-relation-hint">${esc(cart.relationship ? cart.relationship.slice(0, 18) : '点击右侧按钮插入')}</span>
                            </div>
                        </div>

                        <div class="pd-card-footer">
                            <div class="pd-card-titles">
                                <div class="pd-card-title">${esc(cart.title || '未命名卡带')}</div>
                                <div class="pd-card-subtitle">${esc(cart.background || '点击右上角编辑卡带背景设定')}</div>
                            </div>
                            <button type="button"
                                    class="pd-insert-cta ${isInserted ? 'pd-inserted' : ''}"
                                    data-action="insert-cart"
                                    data-cart-id="${esc(cart.id)}">
                                ${isInserted ? '✓ 已插入' : '⬆ 插入卡槽'}
                            </button>
                        </div>
                    </div>
                `;
            })
            .join('');

        const dotsHtml = state.cartridges
            .map(
                (c, idx) =>
                    `<button type="button" class="pd-deck-dot ${idx === state.deckTopIndex ? 'pd-dot-active' : ''}" data-dot-index="${idx}" title="${esc(c.title)}"></button>`
            )
            .join('');

        return `
            <div class="pd-section-header">
                <span class="pd-section-label">🎮 身份卡带库 · Identity Deck (${count})</span>
                <div class="pd-section-tools">
                    <button type="button" class="pd-mini-pill-btn pd-primary" id="pd-add-cart-btn">＋ 新建卡带</button>
                </div>
            </div>

            <div class="pd-deck-wrapper">
                <div class="pd-deck-stage" id="pd-deck-stage">
                    ${cardsHtml}
                </div>

                <div class="pd-deck-controls">
                    <button type="button" class="pd-nav-arrow" id="pd-deck-prev-btn" ${count > 1 ? '' : 'disabled'} title="上一张卡带">‹</button>
                    <div class="pd-deck-dots">${dotsHtml}</div>
                    <button type="button" class="pd-nav-arrow" id="pd-deck-next-btn" ${count > 1 ? '' : 'disabled'} title="下一张卡带">›</button>
                </div>
                <div class="pd-swipe-tip">左右拖拽卡片丝滑切换 · 点击「插入卡槽」立即装配</div>
            </div>
        `;
    }

    /** 渲染底部工具条（JSON 备份导出/导入） */
    function renderFooterBar() {
        return `
            <div class="pd-footer-bar">
                <button type="button" class="pd-mini-pill-btn" id="pd-export-json-btn">⬇ 导出 JSON 备份</button>
                <button type="button" class="pd-mini-pill-btn" id="pd-import-json-btn">⬆ 导入 JSON 备份</button>
                <input type="file" id="pd-import-file-input" accept="application/json,.json" style="display:none;" />
            </div>
        `;
    }

    /** 绑定上半区底模事件 */
    function bindBaseEvents() {
        const prevBtn = document.getElementById('pd-base-prev-btn');
        const nextBtn = document.getElementById('pd-base-next-btn');
        const addBtn = document.getElementById('pd-add-base-btn');
        const editBtn = document.getElementById('pd-edit-base-btn');
        const avatarTrigger = document.getElementById('pd-id-avatar-trigger');
        const delBtn = document.getElementById('pd-del-base-btn');
        const dockSecretToggle = document.getElementById('pd-dock-secret-toggle');
        const dockEjectBtn = document.getElementById('pd-dock-eject-btn');

        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                if (state.bases.length <= 1) return;
                const idx = state.bases.findIndex((b) => b.id === state.activeBaseId);
                const nextIdx = (idx - 1 + state.bases.length) % state.bases.length;
                state.activeBaseId = state.bases[nextIdx].id;
                saveState();
                renderAll();
            });
        }

        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                if (state.bases.length <= 1) return;
                const idx = state.bases.findIndex((b) => b.id === state.activeBaseId);
                const nextIdx = (idx + 1) % state.bases.length;
                state.activeBaseId = state.bases[nextIdx].id;
                saveState();
                renderAll();
            });
        }

        if (addBtn) {
            addBtn.addEventListener('click', () => openBaseEditorModal(null));
        }

        const openCurrentBase = () => {
            const base = getActiveBase();
            if (base) openBaseEditorModal(base);
        };
        if (editBtn) editBtn.addEventListener('click', openCurrentBase);
        if (avatarTrigger) avatarTrigger.addEventListener('click', openCurrentBase);

        if (delBtn) {
            delBtn.addEventListener('click', () => {
                if (state.bases.length <= 1) {
                    showToast('至少需要保留 1 个底模');
                    return;
                }
                const base = getActiveBase();
                if (!base) return;
                if (!confirm(`确定要删除底模「${base.name || '未命名'}」吗？`)) return;
                state.bases = state.bases.filter((b) => b.id !== base.id);
                state.activeBaseId = state.bases[0].id;
                saveState();
                renderAll();
                showToast('已删除底模');
            });
        }

        if (dockSecretToggle) {
            dockSecretToggle.addEventListener('click', () => {
                const cart = getInsertedCartridge();
                if (!cart) return;
                cart.secretRevealed = !cart.secretRevealed;
                saveState();
                renderAll();
                showToast(cart.secretRevealed ? '🔓 马甲已切换为「已公开（明牌）」' : '🔒 马甲已切换为「未掉马（仅AI知晓）」');
            });
        }

        if (dockEjectBtn) {
            dockEjectBtn.addEventListener('click', () => {
                state.insertedCartridgeId = null;
                saveState();
                renderAll();
                showToast('已弹出身份卡带，当前仅使用基础底模');
            });
        }
    }

    /** 绑定下半区堆叠卡带事件（含触屏/鼠标丝滑拖拽切卡 + 吸附插卡动效） */
    function bindDeckEvents() {
        const addCartBtn = document.getElementById('pd-add-cart-btn');
        const emptyAddBtn = document.getElementById('pd-empty-add-cart-btn');
        if (addCartBtn) addCartBtn.addEventListener('click', () => openCartridgeEditorModal(null));
        if (emptyAddBtn) emptyAddBtn.addEventListener('click', () => openCartridgeEditorModal(null));

        const prevBtn = document.getElementById('pd-deck-prev-btn');
        const nextBtn = document.getElementById('pd-deck-next-btn');
        if (prevBtn) prevBtn.addEventListener('click', () => cycleDeck(-1));
        if (nextBtn) nextBtn.addEventListener('click', () => cycleDeck(1));

        document.querySelectorAll('.pd-deck-dot').forEach((dot) => {
            dot.addEventListener('click', () => {
                const idx = Number(dot.getAttribute('data-dot-index'));
                if (!Number.isNaN(idx)) {
                    state.deckTopIndex = idx;
                    saveState();
                    renderAll();
                }
            });
        });

        // 卡片内按钮点击（编辑 / 插入卡槽）
        document.querySelectorAll('[data-action="edit-cart"]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const cartId = btn.getAttribute('data-cart-id');
                const cart = state.cartridges.find((c) => c.id === cartId);
                if (cart) openCartridgeEditorModal(cart);
            });
        });

        document.querySelectorAll('[data-action="insert-cart"]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const cartId = btn.getAttribute('data-cart-id');
                animateInsertCartridge(cartId);
            });
        });

        // 顶层卡片拖拽切卡交互（Pointer Events 统一兼容手机触屏、iPad、桌面鼠标）
        const topCard = document.querySelector('.pd-cartridge-card[data-stack-pos="0"]');
        if (topCard && state.cartridges.length > 1) {
            topCard.addEventListener('pointerdown', (e) => {
                if (e.target.closest('button')) return;
                topCard.setPointerCapture(e.pointerId);
                dragState = {
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    dx: 0,
                    dy: 0,
                    card: topCard,
                };
                topCard.classList.add('pd-dragging');
            });

            topCard.addEventListener('pointermove', (e) => {
                if (!dragState || dragState.pointerId !== e.pointerId) return;
                const dx = e.clientX - dragState.startX;
                const dy = (e.clientY - dragState.startY) * 0.25;
                dragState.dx = dx;
                dragState.dy = dy;

                const rotate = dx * 0.055;
                topCard.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${rotate}deg)`;

                // 联动微调后排卡片放大预览
                const progress = Math.min(Math.abs(dx) / 140, 1);
                const card1 = document.querySelector('.pd-cartridge-card[data-stack-pos="1"]');
                if (card1) {
                    const x1 = 42 - 42 * progress * 0.6;
                    const y1 = 12 - 12 * progress * 0.6;
                    const s1 = 0.92 + 0.08 * progress * 0.6;
                    card1.style.transition = 'none';
                    card1.style.transform = `translate3d(${x1}px, ${y1}px, 0) scale(${s1})`;
                }
            });

            const finishDrag = (e) => {
                if (!dragState || dragState.pointerId !== e.pointerId) return;
                const { dx, card } = dragState;
                dragState = null;
                card.classList.remove('pd-dragging');

                const card1 = document.querySelector('.pd-cartridge-card[data-stack-pos="1"]');
                if (card1) {
                    card1.style.transition = '';
                    card1.style.transform = '';
                }

                const threshold = 78;
                if (Math.abs(dx) >= threshold) {
                    const dir = dx < 0 ? 1 : -1;
                    card.classList.add(dx < 0 ? 'pd-fly-left' : 'pd-fly-right');
                    setTimeout(() => {
                        cycleDeck(dir);
                    }, 260);
                } else {
                    // 弹簧阻尼回弹
                    card.style.transition = 'transform 0.42s cubic-bezier(0.34, 1.56, 0.64, 1)';
                    card.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
                    setTimeout(() => {
                        card.style.transition = '';
                        card.style.transform = '';
                    }, 430);
                }
            };

            topCard.addEventListener('pointerup', finishDrag);
            topCard.addEventListener('pointercancel', finishDrag);
        }
    }

    /** 切换堆叠卡带顺序 */
    function cycleDeck(delta) {
        const count = state.cartridges.length;
        if (count <= 1) return;
        state.deckTopIndex = (state.deckTopIndex + delta + count) % count;
        saveState();
        renderAll();
    }

    /** 执行向上吸附进顶部底模卡槽的插卡动画 */
    function animateInsertCartridge(cartId) {
        const cart = state.cartridges.find((c) => c.id === cartId);
        if (!cart) return;

        const topCard = document.querySelector(`.pd-cartridge-card[data-cart-id="${cartId}"]`);
        const idCard = document.getElementById('pd-id-card');
        const root = document.getElementById('persona-deck-root');
        const themeObj = THEME_PRESETS[cart.theme] || THEME_PRESETS.mint;

        if (root) {
            root.style.setProperty('--pd-accent-glow', themeObj.accent);
        }

        if (topCard) {
            topCard.classList.add('pd-inserting-up');
        }
        if (idCard) {
            idCard.classList.add('pd-slot-glow');
        }

        setTimeout(() => {
            state.insertedCartridgeId = cartId;
            saveState();
            renderAll();

            // 重新渲染后短暂保持槽位高亮光晕，强化插卡反馈
            const newIdCard = document.getElementById('pd-id-card');
            if (newIdCard) {
                newIdCard.classList.add('pd-slot-glow');
                setTimeout(() => newIdCard.classList.remove('pd-slot-glow'), 650);
            }
            showToast(`已插入卡带「${cart.title}」`);
        }, 340);
    }

    /** 绑定底部导入导出事件 */
    function bindFooterEvents() {
        const exportBtn = document.getElementById('pd-export-json-btn');
        const importBtn = document.getElementById('pd-import-json-btn');
        const fileInput = document.getElementById('pd-import-file-input');

        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                const payload = JSON.stringify(state, null, 2);
                const blob = new Blob([payload], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `persona-deck-backup-${new Date().toISOString().slice(0, 10)}.json`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
                showToast('已导出 JSON 备份文件');
            });
        }

        if (importBtn && fileInput) {
            importBtn.addEventListener('click', () => fileInput.click());
            fileInput.addEventListener('change', (e) => {
                const file = e.target.files && e.target.files[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                    try {
                        const parsed = JSON.parse(String(reader.result));
                        if (!parsed || !Array.isArray(parsed.bases) || !Array.isArray(parsed.cartridges)) {
                            throw new Error('JSON 结构不符合 Persona Deck 备份格式');
                        }
                        state = {
                            ...createDefaultState(),
                            ...parsed,
                        };
                        if (!state.bases.some((b) => b.id === state.activeBaseId)) {
                            state.activeBaseId = state.bases[0] ? state.bases[0].id : null;
                        }
                        if (state.insertedCartridgeId && !state.cartridges.some((c) => c.id === state.insertedCartridgeId)) {
                            state.insertedCartridgeId = null;
                        }
                        state.deckTopIndex = 0;
                        saveState();
                        renderAll();
                        showToast('JSON 备份导入成功');
                    } catch (err) {
                        alert(`导入失败：${err.message}`);
                    }
                };
                reader.readAsText(file);
                fileInput.value = '';
            });
        }
    }

    /** 关闭所有弹窗 */
    function closeModals() {
        document.querySelectorAll('.pd-modal-overlay').forEach((el) => el.remove());
    }

    /** 弹窗：新建 / 编辑底模 (Base Profile) */
    function openBaseEditorModal(existingBase) {
        closeModals();
        const isEdit = Boolean(existingBase);
        const data = existingBase
            ? { ...existingBase }
            : {
                  id: uid('base'),
                  avatar: '',
                  name: '',
                  gender: '',
                  age: '',
                  birthday: '',
                  appearance: '',
                  personality: '',
                  likesDislikes: '',
                  habits: '',
              };

        const overlay = document.createElement('div');
        overlay.className = 'pd-modal-overlay';
        overlay.innerHTML = `
            <div class="pd-modal-card">
                <div class="pd-modal-header">
                    <h3 class="pd-modal-title">${isEdit ? '✎ 编辑底模档案' : '🪪 新建底模档案'}</h3>
                    <button type="button" class="pd-modal-close">×</button>
                </div>
                <div class="pd-modal-body">
                    <div class="pd-field">
                        <label>头像（支持上传本地图片或填写图片链接）</label>
                        <div class="pd-avatar-editor-row">
                            <div class="pd-avatar-preview-box" id="pd-avatar-preview">
                                ${data.avatar ? `<img src="${esc(data.avatar)}" />` : '👤'}
                            </div>
                            <div class="pd-avatar-inputs">
                                <input type="url" id="pd-f-avatar" value="${esc(data.avatar)}" placeholder="输入头像图片 URL..." />
                                <label class="pd-upload-label">
                                    📷 上传本地头像
                                    <input type="file" id="pd-f-avatar-file" accept="image/*" style="display:none;" />
                                </label>
                            </div>
                        </div>
                    </div>

                    <div class="pd-field">
                        <label>姓名 *</label>
                        <input type="text" id="pd-f-name" value="${esc(data.name)}" placeholder="例如：林栖" />
                    </div>

                    <div class="pd-form-row-3">
                        <div class="pd-field">
                            <label>性别</label>
                            <input type="text" id="pd-f-gender" value="${esc(data.gender)}" placeholder="女 / 男 / 其他" />
                        </div>
                        <div class="pd-field">
                            <label>年龄</label>
                            <input type="text" id="pd-f-age" value="${esc(data.age)}" placeholder="21" />
                        </div>
                        <div class="pd-field">
                            <label>生日</label>
                            <input type="text" id="pd-f-birthday" value="${esc(data.birthday)}" placeholder="10月14日" />
                        </div>
                    </div>

                    <div class="pd-field">
                        <label>外貌特征</label>
                        <textarea id="pd-f-appearance" placeholder="发色、瞳色、体型、穿衣风格、标志性特征...">${esc(data.appearance)}</textarea>
                    </div>

                    <div class="pd-field">
                        <label>核心性格</label>
                        <textarea id="pd-f-personality" placeholder="核心性格特质、处事方式、情绪表达...">${esc(data.personality)}</textarea>
                    </div>

                    <div class="pd-field">
                        <label>喜好与雷点</label>
                        <textarea id="pd-f-likes" placeholder="喜欢的事物、讨厌或绝对不能触碰的底线...">${esc(data.likesDislikes)}</textarea>
                    </div>

                    <div class="pd-field">
                        <label>固定小习惯</label>
                        <textarea id="pd-f-habits" placeholder="口头禅、下意识的小动作、生活习惯...">${esc(data.habits)}</textarea>
                    </div>
                </div>
                <div class="pd-modal-footer">
                    <button type="button" class="pd-btn-secondary" id="pd-modal-cancel">取消</button>
                    <button type="button" class="pd-btn-primary" id="pd-modal-save">保存底模</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const avatarInput = overlay.querySelector('#pd-f-avatar');
        const avatarPreview = overlay.querySelector('#pd-avatar-preview');
        const avatarFile = overlay.querySelector('#pd-f-avatar-file');

        avatarInput.addEventListener('input', () => {
            const val = avatarInput.value.trim();
            avatarPreview.innerHTML = val ? `<img src="${esc(val)}" />` : '👤';
        });

        avatarFile.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            try {
                const compressed = await compressAvatarFile(file, 256);
                avatarInput.value = compressed;
                avatarPreview.innerHTML = `<img src="${compressed}" />`;
                showToast('头像已压缩加载');
            } catch (err) {
                showToast('图片读取失败');
            }
        });

        overlay.querySelector('.pd-modal-close').addEventListener('click', closeModals);
        overlay.querySelector('#pd-modal-cancel').addEventListener('click', closeModals);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeModals();
        });

        overlay.querySelector('#pd-modal-save').addEventListener('click', () => {
            const name = overlay.querySelector('#pd-f-name').value.trim();
            if (!name) {
                showToast('请填写底模姓名');
                overlay.querySelector('#pd-f-name').focus();
                return;
            }

            const updated = {
                id: data.id,
                avatar: avatarInput.value.trim(),
                name,
                gender: overlay.querySelector('#pd-f-gender').value.trim(),
                age: overlay.querySelector('#pd-f-age').value.trim(),
                birthday: overlay.querySelector('#pd-f-birthday').value.trim(),
                appearance: overlay.querySelector('#pd-f-appearance').value.trim(),
                personality: overlay.querySelector('#pd-f-personality').value.trim(),
                likesDislikes: overlay.querySelector('#pd-f-likes').value.trim(),
                habits: overlay.querySelector('#pd-f-habits').value.trim(),
            };

            if (isEdit) {
                const idx = state.bases.findIndex((b) => b.id === updated.id);
                if (idx !== -1) state.bases[idx] = updated;
            } else {
                state.bases.push(updated);
                state.activeBaseId = updated.id;
            }

            saveState();
            closeModals();
            renderAll();
            showToast(isEdit ? '底模已更新' : '已创建新底模');
        });
    }

    /** 弹窗：新建 / 编辑身份卡带 (Identity Cartridge) */
    function openCartridgeEditorModal(existingCart) {
        closeModals();
        const isEdit = Boolean(existingCart);
        const data = existingCart
            ? { ...existingCart, tags: Array.isArray(existingCart.tags) ? [...existingCart.tags] : [] }
            : {
                  id: uid('cart'),
                  title: '',
                  theme: 'mint',
                  tags: ['新身份', '自定义'],
                  background: '',
                  relationship: '',
                  extra: '',
                  secretContent: '',
                  secretRevealed: false,
              };

        let selectedTheme = THEME_PRESETS[data.theme] ? data.theme : 'mint';
        let secretRevealed = Boolean(data.secretRevealed);

        const swatchesHtml = Object.entries(THEME_PRESETS)
            .map(
                ([key, cfg]) =>
                    `<button type="button" class="pd-swatch ${key === selectedTheme ? 'pd-swatch-selected' : ''}" data-theme-key="${key}" style="background:${cfg.swatch}" title="${cfg.label}"></button>`
            )
            .join('');

        const overlay = document.createElement('div');
        overlay.className = 'pd-modal-overlay';
        overlay.innerHTML = `
            <div class="pd-modal-card">
                <div class="pd-modal-header">
                    <h3 class="pd-modal-title">${isEdit ? '🎮 编辑身份卡带' : '🎮 新建身份卡带'}</h3>
                    <button type="button" class="pd-modal-close">×</button>
                </div>
                <div class="pd-modal-body">
                    <div class="pd-field">
                        <label>卡带标题 *</label>
                        <input type="text" id="pd-c-title" value="${esc(data.title)}" placeholder="例如：寄宿美术生 / 财团特助" />
                    </div>

                    <div class="pd-form-row">
                        <div class="pd-field">
                            <label>卡带主题色</label>
                            <div class="pd-theme-swatches" id="pd-c-swatches">
                                ${swatchesHtml}
                            </div>
                        </div>
                        <div class="pd-field">
                            <label>悬浮标签（逗号分隔，展示前2个）</label>
                            <input type="text" id="pd-c-tags" value="${esc(data.tags.join('，'))}" placeholder="温柔慢热，合租日常" />
                        </div>
                    </div>

                    <div class="pd-field">
                        <label>家庭与身份背景</label>
                        <textarea id="pd-c-background" placeholder="此世界观下的职业、家庭情况、社会身份与经历...">${esc(data.background)}</textarea>
                    </div>

                    <div class="pd-field">
                        <label>与角色的初始关系</label>
                        <textarea id="pd-c-relationship" placeholder="例如：青梅竹马、刚搬来的室友、死对头、上下级...">${esc(data.relationship)}</textarea>
                    </div>

                    <div class="pd-field">
                        <label>其他补充设定</label>
                        <textarea id="pd-c-extra" placeholder="随身物品、当前剧情节点、额外规则说明...">${esc(data.extra)}</textarea>
                    </div>

                    <div class="pd-secret-box">
                        <div class="pd-secret-box-header">
                            <span class="pd-secret-box-title">🕶️ 隐藏设定 / 马甲暗线框</span>
                            <div class="pd-secret-switch">
                                <button type="button" class="pd-secret-opt ${!secretRevealed ? 'pd-opt-active-hidden' : ''}" id="pd-opt-hidden">🔒 未掉马（仅AI知晓）</button>
                                <button type="button" class="pd-secret-opt ${secretRevealed ? 'pd-opt-active-public' : ''}" id="pd-opt-public">🔓 已公开（明牌）</button>
                            </div>
                        </div>
                        <textarea id="pd-c-secret" placeholder="填写隐藏身份、真实目的或暗线真相。未掉马时将自动附加严格防读心约束指令...">${esc(data.secretContent)}</textarea>
                        <div class="pd-secret-hint" id="pd-secret-hint-text">
                            ${
                                secretRevealed
                                    ? '当前为「已公开（明牌）」：将作为常规公开设定正常注入，角色可以直接知晓。'
                                    : '当前为「未掉马（仅AI知晓）」：将自动包裹严格隐藏约束指令，禁止角色在剧情正式揭穿前读心或提前点破。'
                            }
                        </div>
                    </div>
                </div>
                <div class="pd-modal-footer">
                    ${isEdit ? '<button type="button" class="pd-btn-danger" id="pd-modal-delete">删除卡带</button>' : ''}
                    <button type="button" class="pd-btn-secondary" id="pd-modal-cancel">取消</button>
                    <button type="button" class="pd-btn-primary" id="pd-modal-save">保存卡带</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        // 主题色切换
        overlay.querySelectorAll('.pd-swatch').forEach((sw) => {
            sw.addEventListener('click', () => {
                selectedTheme = sw.getAttribute('data-theme-key');
                overlay.querySelectorAll('.pd-swatch').forEach((s) => s.classList.remove('pd-swatch-selected'));
                sw.classList.add('pd-swatch-selected');
            });
        });

        // 马甲状态切换
        const optHidden = overlay.querySelector('#pd-opt-hidden');
        const optPublic = overlay.querySelector('#pd-opt-public');
        const hintText = overlay.querySelector('#pd-secret-hint-text');

        const refreshSecretSwitch = () => {
            optHidden.classList.toggle('pd-opt-active-hidden', !secretRevealed);
            optPublic.classList.toggle('pd-opt-active-public', secretRevealed);
            hintText.textContent = secretRevealed
                ? '当前为「已公开（明牌）」：将作为常规公开设定正常注入，角色可以直接知晓。'
                : '当前为「未掉马（仅AI知晓）」：将自动包裹严格隐藏约束指令，禁止角色在剧情正式揭穿前读心或提前点破。';
        };

        optHidden.addEventListener('click', () => {
            secretRevealed = false;
            refreshSecretSwitch();
        });
        optPublic.addEventListener('click', () => {
            secretRevealed = true;
            refreshSecretSwitch();
        });

        overlay.querySelector('.pd-modal-close').addEventListener('click', closeModals);
        overlay.querySelector('#pd-modal-cancel').addEventListener('click', closeModals);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeModals();
        });

        const deleteBtn = overlay.querySelector('#pd-modal-delete');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', () => {
                if (!confirm(`确定要删除身份卡带「${data.title || '未命名'}」吗？`)) return;
                state.cartridges = state.cartridges.filter((c) => c.id !== data.id);
                if (state.insertedCartridgeId === data.id) {
                    state.insertedCartridgeId = null;
                }
                if (state.deckTopIndex >= state.cartridges.length) {
                    state.deckTopIndex = 0;
                }
                saveState();
                closeModals();
                renderAll();
                showToast('已删除卡带');
            });
        }

        overlay.querySelector('#pd-modal-save').addEventListener('click', () => {
            const title = overlay.querySelector('#pd-c-title').value.trim();
            if (!title) {
                showToast('请填写卡带标题');
                overlay.querySelector('#pd-c-title').focus();
                return;
            }

            const rawTags = overlay.querySelector('#pd-c-tags').value.trim();
            const tags = rawTags
                ? rawTags
                      .split(/[,，、\s]+/)
                      .map((t) => t.trim())
                      .filter(Boolean)
                : [];

            const updated = {
                id: data.id,
                title,
                theme: selectedTheme,
                tags,
                background: overlay.querySelector('#pd-c-background').value.trim(),
                relationship: overlay.querySelector('#pd-c-relationship').value.trim(),
                extra: overlay.querySelector('#pd-c-extra').value.trim(),
                secretContent: overlay.querySelector('#pd-c-secret').value.trim(),
                secretRevealed,
            };

            if (isEdit) {
                const idx = state.cartridges.findIndex((c) => c.id === updated.id);
                if (idx !== -1) state.cartridges[idx] = updated;
            } else {
                state.cartridges.unshift(updated);
                state.deckTopIndex = 0;
            }

            saveState();
            closeModals();
            renderAll();
            showToast(isEdit ? '卡带已更新' : '已创建新卡带');
        });
    }

    /** 弹窗：预览当前实时拼接并注入上下文的完整提示词 */
    function openPromptPreviewModal() {
        closeModals();
        const promptText = buildInjectedPrompt() || '（当前暂无可注入的人设内容）';

        const overlay = document.createElement('div');
        overlay.className = 'pd-modal-overlay';
        overlay.innerHTML = `
            <div class="pd-modal-card">
                <div class="pd-modal-header">
                    <h3 class="pd-modal-title">👁 当前注入上下文的完整人设提示词</h3>
                    <button type="button" class="pd-modal-close">×</button>
                </div>
                <div class="pd-modal-body">
                    <div class="pd-prompt-preview-box">${esc(promptText)}</div>
                </div>
                <div class="pd-modal-footer">
                    <button type="button" class="pd-btn-secondary" id="pd-copy-prompt-btn">复制文本</button>
                    <button type="button" class="pd-btn-primary" id="pd-close-preview-btn">完成</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);
        overlay.querySelector('.pd-modal-close').addEventListener('click', closeModals);
        overlay.querySelector('#pd-close-preview-btn').addEventListener('click', closeModals);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeModals();
        });
        overlay.querySelector('#pd-copy-prompt-btn').addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(promptText);
                showToast('已复制提示词到剪贴板');
            } catch {
                showToast('复制失败，请手动选中复制');
            }
        });
    }

    /** 绑定 SillyTavern 生命周期钩子，确保发送消息前实时同步 */
    function bindSillyTavernHooks() {
        const ctx = getSTContext();
        if (!ctx || !ctx.eventSource || !ctx.event_types) return;

        const { eventSource, event_types } = ctx;

        if (event_types.GENERATION_STARTED) {
            eventSource.on(event_types.GENERATION_STARTED, () => {
                syncPromptToSillyTavern();
            });
        }

        if (event_types.CHAT_CHANGED) {
            eventSource.on(event_types.CHAT_CHANGED, () => {
                syncPromptToSillyTavern();
            });
        }

        if (event_types.APP_READY) {
            eventSource.on(event_types.APP_READY, () => {
                if (!isMounted) mountPersonaDeck();
                syncPromptToSillyTavern();
            });
        }
    }

    /** 插件启动入口 */
    function init() {
        loadState();
        bindSillyTavernHooks();
        syncPromptToSillyTavern();

        if (!mountPersonaDeck()) {
            // 若 DOM 尚未渲染完成，监听直至 #PersonaManagement 出现
            const observer = new MutationObserver(() => {
                if (mountPersonaDeck()) {
                    observer.disconnect();
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

```
