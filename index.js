import { extension_settings } from "../../../extensions.js";
import {
    saveSettingsDebounced,
    setExtensionPrompt,
    extension_prompt_types,
    eventSource,
    event_types,
} from "../../../../script.js";

const EXT_NAME = "persona-deck";
const STORAGE_KEY = "persona_deck_data_v2";
const PROMPT_KEY = "persona_deck_injected_persona";

const THEMES = ["mint", "butter", "sky", "peach", "lilac", "mist"];

let state = null;
let nativeMode = false;
let currentCenterIndex = 0;
let scrollRafId = null;
let modalState = {
    type: null, // "base" | "cartridge"
    editId: null,
    deleteArmed: false,
};

function createDefaultState() {
    return {
        bases: [],
        cartridges: [],
        activeBaseId: null,
        activeCartridgeId: null,
    };
}

function generateId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function sanitizeState(raw) {
    const def = createDefaultState();
    if (!raw || typeof raw !== "object") return def;

    const bases = Array.isArray(raw.bases) ? raw.bases : [];
    const cartridges = Array.isArray(raw.cartridges) ? raw.cartridges : [];

    const validBaseIds = new Set(bases.map((b) => b.id));
    const validCartIds = new Set(cartridges.map((c) => c.id));

    const activeBaseId = validBaseIds.has(raw.activeBaseId)
        ? raw.activeBaseId
        : (bases[0]?.id ?? null);
    const activeCartridgeId = validCartIds.has(raw.activeCartridgeId)
        ? raw.activeCartridgeId
        : null;

    return {
        bases,
        cartridges,
        activeBaseId,
        activeCartridgeId,
    };
}

function loadState() {
    let loaded = null;
    if (extension_settings[EXT_NAME] && typeof extension_settings[EXT_NAME] === "object") {
        loaded = extension_settings[EXT_NAME];
    } else {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) loaded = JSON.parse(raw);
        } catch (err) {
            console.warn("[Persona Deck] localStorage parse failed:", err);
        }
    }
    state = sanitizeState(loaded);
    saveState(false);
}

function saveState(syncPromptNow = true) {
    extension_settings[EXT_NAME] = state;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
        console.warn("[Persona Deck] localStorage save failed:", err);
    }
    if (typeof saveSettingsDebounced === "function") {
        saveSettingsDebounced();
    }
    if (syncPromptNow) {
        syncPersonaPrompt();
    }
}

function getActiveBase() {
    if (!state.activeBaseId) return null;
    return state.bases.find((b) => b.id === state.activeBaseId) || null;
}

function getActiveCartridge() {
    if (!state.activeCartridgeId) return null;
    return state.cartridges.find((c) => c.id === state.activeCartridgeId) || null;
}

/* ==========================================================================
   只读同步酒馆原生 User 人设（绝对不修改或清空原生数据）
   ========================================================================== */
function getNativePowerUser() {
    try {
        const ctx = window.SillyTavern?.getContext?.();
        if (ctx && ctx.powerUserSettings) {
            return ctx.powerUserSettings;
        }
    } catch (err) {
        console.warn("[Persona Deck] getContext failed:", err);
    }
    return window.power_user || null;
}

function syncNativePersonas(isAuto = false) {
    const pu = getNativePowerUser();
    if (!pu || !pu.personas || typeof pu.personas !== "object") {
        if (!isAuto) showToast("未检测到原生人设");
        return 0;
    }

    const personasMap = pu.personas;
    const descriptionsMap = pu.persona_descriptions || {};
    const entries = Object.entries(personasMap);

    if (!entries.length) {
        if (!isAuto) showToast("原生人设为空");
        return 0;
    }

    let addedCount = 0;

    for (const [avatarKey, rawName] of entries) {
        if (!avatarKey) continue;

        const name = String(rawName || "").trim() || avatarKey.replace(/\.[^.]+$/, "");
        const descEntry = descriptionsMap[avatarKey];
        let descText = "";
        if (typeof descEntry === "string") {
            descText = descEntry.trim();
        } else if (descEntry && typeof descEntry === "object" && typeof descEntry.description === "string") {
            descText = descEntry.description.trim();
        }

        const avatarUrl = `User Avatars/${encodeURIComponent(avatarKey)}`;

        // 按 nativeKey 去重，避免重复导入；已有项不覆盖用户的自定义编辑
        const exists = state.bases.some(
            (b) => b.nativeKey === avatarKey || (!b.nativeKey && b.name === name)
        );
        if (exists) continue;

        state.bases.push({
            id: generateId("base"),
            nativeKey: avatarKey,
            avatar: avatarUrl,
            name,
            gender: "",
            age: "",
            birthday: "",
            appearance: "",
            personality: descText,
            likesDislikes: "",
            habits: "",
        });
        addedCount++;
    }

    if (addedCount > 0) {
        if (!state.activeBaseId && state.bases.length > 0) {
            state.activeBaseId = state.bases[0].id;
        }
        saveState(true);
        renderBaseSection();
        if (!isAuto) showToast(`已同步 ${addedCount} 个原生人设`);
    } else if (!isAuto) {
        showToast("原生人设已是最新");
    }

    return addedCount;
}

/* ==========================================================================
   提示词自动拼接与注入
   ========================================================================== */
function buildPersonaPrompt() {
    const base = getActiveBase();
    const cart = getActiveCartridge();
    if (!base && !cart) return "";

    const blocks = [];

    if (base) {
        const lines = ["[用户基础人设]"];
        if (base.name) lines.push(`姓名：${base.name}`);
        const meta = [];
        if (base.gender) meta.push(`性别：${base.gender}`);
        if (base.age) meta.push(`年龄：${base.age}`);
        if (base.birthday) meta.push(`生日：${base.birthday}`);
        if (meta.length) lines.push(meta.join(" | "));
        if (base.appearance) lines.push(`外貌特征：${base.appearance}`);
        if (base.personality) lines.push(`核心性格与描述：${base.personality}`);
        if (base.likesDislikes) lines.push(`喜好与雷点：${base.likesDislikes}`);
        if (base.habits) lines.push(`固定小习惯：${base.habits}`);
        blocks.push(lines.join("\n"));
    }

    if (cart) {
        const lines = [`[当前身份：${cart.title || "未命名"}]`];
        if (cart.tag) lines.push(`标签：${cart.tag}`);
        if (cart.background) lines.push(`家庭与身份背景：${cart.background}`);
        if (cart.relationship) lines.push(`与角色的初始关系：${cart.relationship}`);
        if (cart.extra) lines.push(`补充设定：${cart.extra}`);
        blocks.push(lines.join("\n"));

        if (cart.secret && cart.secret.trim()) {
            if (cart.secretHidden !== false) {
                blocks.push(
                    [
                        "[隐藏设定（未掉马 · 仅AI知晓）]",
                        "严格约束：以下内容属于用户的隐藏设定与暗线背景。在剧情中正式揭穿或用户主动坦白之前，任何角色均绝对不可知晓、不可读心、不可通过对话或内心独白提前点破，也不可凭空产生违背其当前认知的怀疑或反应。",
                        cart.secret.trim(),
                    ].join("\n")
                );
            } else {
                blocks.push(`[已公开设定]\n${cart.secret.trim()}`);
            }
        }
    }

    return blocks.join("\n\n");
}

function syncPersonaPrompt() {
    const promptText = buildPersonaPrompt();
    try {
        if (typeof setExtensionPrompt === "function") {
            setExtensionPrompt(
                PROMPT_KEY,
                promptText,
                extension_prompt_types.IN_PROMPT,
                0
            );
        }
    } catch (err) {
        console.warn("[Persona Deck] setExtensionPrompt failed:", err);
    }
}

/* ==========================================================================
   Toast 轻提示
   ========================================================================== */
let toastTimer = null;
function showToast(msg) {
    const root = document.getElementById("pd-root");
    if (!root) return;
    let el = root.querySelector(".pd-toast");
    if (!el) {
        el = document.createElement("div");
        el.className = "pd-toast";
        root.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        el.classList.remove("is-show");
    }, 1800);
}

/* ==========================================================================
   原生面板接管与无缝切换
   ========================================================================== */
function applyNativeVisibility() {
    const container = document.getElementById("PersonaManagement");
    if (!container) return;

    const root = document.getElementById("pd-root");
    const returnBar = document.getElementById("pd-native-return");

    Array.from(container.children).forEach((child) => {
        if (child.id === "pd-root" || child.id === "pd-native-return") return;
        if (nativeMode) {
            child.classList.remove("pd-native-hidden");
        } else {
            child.classList.add("pd-native-hidden");
        }
    });

    if (root) root.style.display = nativeMode ? "none" : "block";
    if (returnBar) returnBar.style.display = nativeMode ? "flex" : "none";
}

function toggleNativeMode(forceValue) {
    nativeMode = typeof forceValue === "boolean" ? forceValue : !nativeMode;
    applyNativeVisibility();
}

/* ==========================================================================
   渲染：底模区域
   ========================================================================== */
function renderBaseSection() {
    const container = document.getElementById("pd-base-section");
    if (!container) return;

    const base = getActiveBase();
    const activeCart = getActiveCartridge();
    const baseCount = state.bases.length;

    let bodyHtml = "";
    if (!base) {
        bodyHtml = `
            <div class="pd-empty">
                <div class="pd-empty-text">暂无底模</div>
                <button type="button" class="pd-primary-pill" data-action="new-base">新建底模</button>
            </div>
        `;
    } else {
        const initial = (base.name || "U").trim().slice(0, 1).toUpperCase();
        const avatarHtml = base.avatar
            ? `<img src="${escapeHtml(base.avatar)}" alt="" onerror="this.style.display='none';this.parentElement.textContent='${escapeHtml(initial)}';" />`
            : `<span>${escapeHtml(initial)}</span>`;

        const metaChips = [base.gender, base.age, base.birthday]
            .filter((v) => v && String(v).trim())
            .map((v) => `<span class="pd-meta-chip">${escapeHtml(v)}</span>`)
            .join("");

        const summaryText =
            base.personality || base.appearance || base.habits || base.likesDislikes || "";

        const switchBtns =
            baseCount > 1
                ? `
                    <button type="button" class="pd-mini-btn" data-action="prev-base" aria-label="上一个">‹</button>
                    <button type="button" class="pd-mini-btn" data-action="next-base" aria-label="下一个">›</button>
                  `
                : "";

        let activeStripHtml = "";
        if (activeCart) {
            const hasSecret = Boolean(activeCart.secret && activeCart.secret.trim());
            const isHidden = activeCart.secretHidden !== false;
            const secretBtn = hasSecret
                ? `<button type="button" class="pd-secret-pill ${isHidden ? "is-hidden" : "is-public"}" data-action="toggle-active-secret">${isHidden ? "未掉马" : "已公开"}</button>`
                : "";
            activeStripHtml = `
                <div class="pd-active-strip">
                    <div class="pd-active-left">
                        <span class="pd-dot is-on"></span>
                        <span class="pd-active-name">${escapeHtml(activeCart.title || "未命名身份")}</span>
                    </div>
                    <div class="pd-active-actions">
                        ${secretBtn}
                        <button type="button" class="pd-unload-btn" data-action="unload-cartridge" aria-label="取消启用">×</button>
                    </div>
                </div>
            `;
        } else {
            activeStripHtml = `
                <div class="pd-active-strip">
                    <div class="pd-active-left">
                        <span class="pd-dot"></span>
                        <span class="pd-active-name is-none">未启用身份</span>
                    </div>
                </div>
            `;
        }

        bodyHtml = `
            <div class="pd-base-card" id="pd-base-card">
                <div class="pd-base-top">
                    <div class="pd-avatar-box">${avatarHtml}</div>
                    <div class="pd-base-main">
                        <div class="pd-base-name-row">
                            <div class="pd-base-name">${escapeHtml(base.name || "未命名")}</div>
                            <div class="pd-base-controls">
                                ${switchBtns}
                                <button type="button" class="pd-mini-btn" data-action="edit-base">编辑</button>
                            </div>
                        </div>
                        ${metaChips ? `<div class="pd-base-meta">${metaChips}</div>` : ""}
                        ${summaryText ? `<div class="pd-base-summary">${escapeHtml(summaryText)}</div>` : ""}
                    </div>
                </div>
                ${activeStripHtml}
            </div>
        `;
    }

    container.innerHTML = `
        <div class="pd-section-head">
            <div class="pd-section-title">
                <span>底模</span>
                ${baseCount ? `<span class="pd-count">${state.bases.findIndex((b) => b.id === state.activeBaseId) + 1}/${baseCount}</span>` : ""}
            </div>
            <button type="button" class="pd-add-btn" data-action="new-base">+ 新建</button>
        </div>
        ${bodyHtml}
    `;
}

/* ==========================================================================
   渲染：塔罗牌横向滑动身份区（滚动时仅切 class，零 DOM 重绘）
   ========================================================================== */
function renderIdentitySection(scrollToId = null) {
    const container = document.getElementById("pd-identity-section");
    if (!container) return;

    const count = state.cartridges.length;

    if (!count) {
        container.innerHTML = `
            <div class="pd-section-head">
                <div class="pd-section-title"><span>身份</span></div>
                <button type="button" class="pd-add-btn" data-action="new-cartridge">+ 新建</button>
            </div>
            <div class="pd-empty">
                <div class="pd-empty-text">暂无身份</div>
                <button type="button" class="pd-primary-pill" data-action="new-cartridge">新建身份</button>
            </div>
        `;
        return;
    }

    const cardsHtml = state.cartridges
        .map((cart, idx) => {
            const isActive = cart.id === state.activeCartridgeId;
            const theme = THEMES.includes(cart.theme) ? cart.theme : "mint";
            const hasSecret = Boolean(cart.secret && cart.secret.trim());
            const isHidden = cart.secretHidden !== false;

            const statusLabel = isActive ? "使用中" : (cart.tag || "身份");
            const snippet = cart.background || cart.relationship || cart.extra || "";
            const subLine = cart.relationship || cart.tag || "";

            const secretTag = hasSecret
                ? `<span class="pd-card-tag ${isHidden ? "is-secret" : "is-public"}">${isHidden ? "隐藏设定 · 未掉马" : "隐藏设定 · 已公开"}</span>`
                : "";

            return `
                <div class="pd-card-slot" data-index="${idx}" data-id="${escapeHtml(cart.id)}">
                    <div class="pd-card ${isActive ? "is-active" : ""}" data-theme="${theme}">
                        <div class="pd-card-stage">
                            <div class="pd-card-head">
                                <div class="pd-status-pill">
                                    <span class="pd-status-dot"></span>
                                    <span>${escapeHtml(statusLabel)}</span>
                                </div>
                                <button type="button" class="pd-card-edit-btn" data-action="edit-cartridge" data-id="${escapeHtml(cart.id)}" aria-label="编辑">···</button>
                            </div>
                            <div class="pd-card-body">
                                ${snippet ? `<div class="pd-card-snippet">${escapeHtml(snippet)}</div>` : ""}
                                <div class="pd-card-tags">
                                    ${cart.tag && isActive ? `<span class="pd-card-tag">${escapeHtml(cart.tag)}</span>` : ""}
                                    ${secretTag}
                                </div>
                            </div>
                        </div>
                        <div class="pd-card-foot">
                            <div class="pd-card-title-box">
                                <div class="pd-card-title">${escapeHtml(cart.title || "未命名")}</div>
                                ${subLine ? `<div class="pd-card-sub">${escapeHtml(subLine)}</div>` : ""}
                            </div>
                            <button type="button" class="pd-use-btn ${isActive ? "is-active" : ""}" data-action="use-cartridge" data-id="${escapeHtml(cart.id)}">
                                ${isActive ? "使用中" : "启用"}
                            </button>
                        </div>
                    </div>
                </div>
            `;
        })
        .join("");

    const dotsHtml = state.cartridges
        .map((_, idx) => `<span class="pd-dot-item" data-dot-index="${idx}"></span>`)
        .join("");

    container.innerHTML = `
        <div class="pd-section-head">
            <div class="pd-section-title">
                <span>身份</span>
                <span class="pd-count">${count}</span>
            </div>
            <button type="button" class="pd-add-btn" data-action="new-cartridge">+ 新建</button>
        </div>
        <div class="pd-carousel" id="pd-carousel">${cardsHtml}</div>
        ${count > 1 ? `<div class="pd-dots" id="pd-dots">${dotsHtml}</div>` : ""}
    `;

    bindCarouselEvents();

    const targetId = scrollToId || state.activeCartridgeId;
    const targetIdx = targetId
        ? Math.max(0, state.cartridges.findIndex((c) => c.id === targetId))
        : Math.min(currentCenterIndex, count - 1);

    requestAnimationFrame(() => {
        scrollCarouselToIndex(targetIdx, false);
        updateCarouselFocusClasses(targetIdx, true);
    });
}

function bindCarouselEvents() {
    const carousel = document.getElementById("pd-carousel");
    if (!carousel) return;

    carousel.addEventListener(
        "scroll",
        () => {
            if (scrollRafId !== null) return;
            scrollRafId = requestAnimationFrame(() => {
                scrollRafId = null;
                detectCenterCard();
            });
        },
        { passive: true }
    );
}

function detectCenterCard() {
    const carousel = document.getElementById("pd-carousel");
    if (!carousel) return;
    const slots = carousel.querySelectorAll(".pd-card-slot");
    if (!slots.length) return;

    const centerX = carousel.scrollLeft + carousel.clientWidth / 2;
    let nearestIdx = 0;
    let minDist = Infinity;

    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const slotCenter = slot.offsetLeft + slot.offsetWidth / 2;
        const dist = Math.abs(slotCenter - centerX);
        if (dist < minDist) {
            minDist = dist;
            nearestIdx = i;
        }
    }

    if (nearestIdx !== currentCenterIndex) {
        updateCarouselFocusClasses(nearestIdx, false);
    }
}

function updateCarouselFocusClasses(centerIdx, force) {
    if (!force && centerIdx === currentCenterIndex) return;
    currentCenterIndex = centerIdx;

    const carousel = document.getElementById("pd-carousel");
    if (!carousel) return;

    const slots = carousel.querySelectorAll(".pd-card-slot");
    slots.forEach((slot, idx) => {
        slot.classList.toggle("is-center", idx === centerIdx);
        slot.classList.toggle("is-left", idx < centerIdx);
        slot.classList.toggle("is-right", idx > centerIdx);
    });

    const dots = document.querySelectorAll("#pd-dots .pd-dot-item");
    dots.forEach((dot, idx) => {
        dot.classList.toggle("is-active", idx === centerIdx);
    });
}

function scrollCarouselToIndex(idx, smooth = true) {
    const carousel = document.getElementById("pd-carousel");
    if (!carousel) return;
    const slot = carousel.querySelector(`.pd-card-slot[data-index="${idx}"]`);
    if (!slot) return;
    const targetLeft = slot.offsetLeft - (carousel.clientWidth - slot.offsetWidth) / 2;
    carousel.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: smooth ? "smooth" : "auto",
    });
}

function refreshCartridgeActiveVisuals() {
    const carousel = document.getElementById("pd-carousel");
    if (!carousel) return;

    carousel.querySelectorAll(".pd-card-slot").forEach((slot) => {
        const id = slot.dataset.id;
        const cart = state.cartridges.find((c) => c.id === id);
        if (!cart) return;

        const isActive = id === state.activeCartridgeId;
        const card = slot.querySelector(".pd-card");
        const useBtn = slot.querySelector(".pd-use-btn");
        const statusText = slot.querySelector(".pd-status-pill span:last-child");

        if (card) card.classList.toggle("is-active", isActive);
        if (useBtn) {
            useBtn.classList.toggle("is-active", isActive);
            useBtn.textContent = isActive ? "使用中" : "启用";
        }
        if (statusText) {
            statusText.textContent = isActive ? "使用中" : (cart.tag || "身份");
        }
    });
}

function pulseBaseSlotGlow() {
    const card = document.getElementById("pd-base-card");
    if (!card) return;
    card.classList.remove("pd-slot-glow");
    void card.offsetWidth;
    card.classList.add("pd-slot-glow");
    setTimeout(() => card.classList.remove("pd-slot-glow"), 550);
}

/* ==========================================================================
   弹窗系统（挂载在 #PersonaManagement 内并阻止冒泡）
   ========================================================================== */
function openModal(type, editId = null) {
    modalState = {
        type,
        editId,
        deleteArmed: false,
    };

    const backdrop = document.getElementById("pd-modal-backdrop");
    const box = document.getElementById("pd-modal-box");
    if (!backdrop || !box) return;

    if (type === "base") {
        const item = editId ? state.bases.find((b) => b.id === editId) : null;
        const initial = (item?.name || "U").trim().slice(0, 1).toUpperCase();
        box.innerHTML = `
            <div class="pd-modal-head">
                <div class="pd-modal-title">${item ? "编辑底模" : "新建底模"}</div>
                <button type="button" class="pd-modal-close" data-modal-action="close" aria-label="关闭">×</button>
            </div>
            <div class="pd-modal-body">
                <div class="pd-field">
                    <label class="pd-label">头像</label>
                    <div class="pd-avatar-editor">
                        <div class="pd-avatar-preview" id="pd-f-avatar-preview">
                            ${item?.avatar ? `<img src="${escapeHtml(item.avatar)}" alt="" />` : `<span>${escapeHtml(initial)}</span>`}
                        </div>
                        <div class="pd-avatar-inputs">
                            <input type="text" class="pd-input" id="pd-f-avatar" placeholder="图片链接或本地上传" value="${escapeHtml(item?.avatar || "")}" />
                            <div class="pd-upload-row">
                                <label class="pd-upload-label">
                                    上传图片
                                    <input type="file" id="pd-f-avatar-file" accept="image/*" style="display:none;" />
                                </label>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="pd-field">
                    <label class="pd-label">姓名 *</label>
                    <input type="text" class="pd-input" id="pd-f-name" placeholder="输入姓名" value="${escapeHtml(item?.name || "")}" />
                </div>
                <div class="pd-field-row">
                    <div class="pd-field">
                        <label class="pd-label">性别</label>
                        <input type="text" class="pd-input" id="pd-f-gender" placeholder="如：女" value="${escapeHtml(item?.gender || "")}" />
                    </div>
                    <div class="pd-field">
                        <label class="pd-label">年龄</label>
                        <input type="text" class="pd-input" id="pd-f-age" placeholder="如：19" value="${escapeHtml(item?.age || "")}" />
                    </div>
                    <div class="pd-field">
                        <label class="pd-label">生日</label>
                        <input type="text" class="pd-input" id="pd-f-birthday" placeholder="如：05.12" value="${escapeHtml(item?.birthday || "")}" />
                    </div>
                </div>
                <div class="pd-field">
                    <label class="pd-label">外貌特征</label>
                    <textarea class="pd-textarea" id="pd-f-appearance" placeholder="发色、瞳色、身形、穿搭风格等">${escapeHtml(item?.appearance || "")}</textarea>
                </div>
                <div class="pd-field">
                    <label class="pd-label">核心性格与描述</label>
                    <textarea class="pd-textarea" id="pd-f-personality" placeholder="性格底色、处事方式或原生人设描述">${escapeHtml(item?.personality || "")}</textarea>
                </div>
                <div class="pd-field">
                    <label class="pd-label">喜好与雷点</label>
                    <textarea class="pd-textarea" id="pd-f-likes" placeholder="喜欢的事物与厌恶的雷区">${escapeHtml(item?.likesDislikes || "")}</textarea>
                </div>
                <div class="pd-field">
                    <label class="pd-label">固定小习惯</label>
                    <textarea class="pd-textarea" id="pd-f-habits" placeholder="口头禅、下意识的小动作等">${escapeHtml(item?.habits || "")}</textarea>
                </div>
            </div>
            <div class="pd-modal-foot">
                ${item ? `<button type="button" class="pd-btn-danger" data-modal-action="delete">删除</button>` : `<span></span>`}
                <div class="pd-modal-foot-right">
                    <button type="button" class="pd-btn-ghost" data-modal-action="close">取消</button>
                    <button type="button" class="pd-primary-pill" data-modal-action="save">保存</button>
                </div>
            </div>
        `;
        bindAvatarInputs();
    } else if (type === "cartridge") {
        const item = editId ? state.cartridges.find((c) => c.id === editId) : null;
        const selectedTheme = THEMES.includes(item?.theme) ? item.theme : "mint";
        const isHidden = item ? item.secretHidden !== false : true;

        const swatchesHtml = THEMES.map(
            (color) =>
                `<button type="button" class="pd-swatch ${color === selectedTheme ? "is-selected" : ""}" data-color="${color}" data-modal-action="pick-theme" aria-label="${color}"></button>`
        ).join("");

        box.innerHTML = `
            <div class="pd-modal-head">
                <div class="pd-modal-title">${item ? "编辑身份" : "新建身份"}</div>
                <button type="button" class="pd-modal-close" data-modal-action="close" aria-label="关闭">×</button>
            </div>
            <div class="pd-modal-body">
                <div class="pd-field">
                    <label class="pd-label">标题 *</label>
                    <input type="text" class="pd-input" id="pd-f-title" placeholder="输入身份名称" value="${escapeHtml(item?.title || "")}" />
                </div>
                <div class="pd-field">
                    <label class="pd-label">标签</label>
                    <input type="text" class="pd-input" id="pd-f-tag" placeholder="简短分类标签（选填）" value="${escapeHtml(item?.tag || "")}" />
                </div>
                <div class="pd-field">
                    <label class="pd-label">卡片主题色</label>
                    <div class="pd-swatches" id="pd-f-swatches" data-selected="${selectedTheme}">${swatchesHtml}</div>
                </div>
                <div class="pd-field">
                    <label class="pd-label">家庭与身份背景</label>
                    <textarea class="pd-textarea" id="pd-f-background" placeholder="出身、职业、当前处境等">${escapeHtml(item?.background || "")}</textarea>
                </div>
                <div class="pd-field">
                    <label class="pd-label">与角色的初始关系</label>
                    <textarea class="pd-textarea" id="pd-f-relationship" placeholder="相识契机、彼此关系定位">${escapeHtml(item?.relationship || "")}</textarea>
                </div>
                <div class="pd-field">
                    <label class="pd-label">其他补充设定</label>
                    <textarea class="pd-textarea" id="pd-f-extra" placeholder="可选补充信息">${escapeHtml(item?.extra || "")}</textarea>
                </div>
                <div class="pd-secret-box">
                    <div class="pd-secret-head">
                        <label class="pd-label" style="margin:0;">隐藏设定</label>
                        <div class="pd-segment" id="pd-f-secret-seg" data-hidden="${isHidden ? "true" : "false"}">
                            <button type="button" class="pd-seg-btn ${isHidden ? "is-active" : ""}" data-modal-action="set-secret" data-hidden="true">未掉马</button>
                            <button type="button" class="pd-seg-btn ${!isHidden ? "is-active" : ""}" data-modal-action="set-secret" data-hidden="false">已公开</button>
                        </div>
                    </div>
                    <textarea class="pd-textarea" id="pd-f-secret" placeholder="未掉马时仅 AI 知晓，角色不可读心或提前点破">${escapeHtml(item?.secret || "")}</textarea>
                </div>
            </div>
            <div class="pd-modal-foot">
                ${item ? `<button type="button" class="pd-btn-danger" data-modal-action="delete">删除</button>` : `<span></span>`}
                <div class="pd-modal-foot-right">
                    <button type="button" class="pd-btn-ghost" data-modal-action="close">取消</button>
                    <button type="button" class="pd-primary-pill" data-modal-action="save">保存</button>
                </div>
            </div>
        `;
    }

    backdrop.classList.add("is-open");
}

function closeModal() {
    const backdrop = document.getElementById("pd-modal-backdrop");
    if (backdrop) backdrop.classList.remove("is-open");
    modalState = { type: null, editId: null, deleteArmed: false };
}

function bindAvatarInputs() {
    const urlInput = document.getElementById("pd-f-avatar");
    const fileInput = document.getElementById("pd-f-avatar-file");
    const preview = document.getElementById("pd-f-avatar-preview");
    if (!urlInput || !fileInput || !preview) return;

    urlInput.addEventListener("input", () => {
        const val = urlInput.value.trim();
        preview.innerHTML = val ? `<img src="${escapeHtml(val)}" alt="" />` : `<span>U</span>`;
    });

    fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        compressImageToDataUrl(file, 256, 0.82)
            .then((dataUrl) => {
                urlInput.value = dataUrl;
                preview.innerHTML = `<img src="${escapeHtml(dataUrl)}" alt="" />`;
            })
            .catch(() => showToast("图片读取失败"));
    });
}

function compressImageToDataUrl(file, maxSize, quality) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => {
            const img = new Image();
            img.onerror = reject;
            img.onload = () => {
                const canvas = document.createElement("canvas");
                let w = img.width;
                let h = img.height;
                if (w > h && w > maxSize) {
                    h = Math.round((h * maxSize) / w);
                    w = maxSize;
                } else if (h >= w && h > maxSize) {
                    w = Math.round((w * maxSize) / h);
                    h = maxSize;
                }
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL("image/jpeg", quality));
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

function handleModalSave() {
    if (modalState.type === "base") {
        const name = document.getElementById("pd-f-name")?.value.trim() || "";
        if (!name) {
            showToast("请填写姓名");
            return;
        }
        const existing = modalState.editId
            ? state.bases.find((b) => b.id === modalState.editId)
            : null;

        const payload = {
            id: modalState.editId || generateId("base"),
            nativeKey: existing?.nativeKey || undefined,
            avatar: document.getElementById("pd-f-avatar")?.value.trim() || "",
            name,
            gender: document.getElementById("pd-f-gender")?.value.trim() || "",
            age: document.getElementById("pd-f-age")?.value.trim() || "",
            birthday: document.getElementById("pd-f-birthday")?.value.trim() || "",
            appearance: document.getElementById("pd-f-appearance")?.value.trim() || "",
            personality: document.getElementById("pd-f-personality")?.value.trim() || "",
            likesDislikes: document.getElementById("pd-f-likes")?.value.trim() || "",
            habits: document.getElementById("pd-f-habits")?.value.trim() || "",
        };

        if (modalState.editId) {
            const idx = state.bases.findIndex((b) => b.id === modalState.editId);
            if (idx !== -1) state.bases[idx] = payload;
        } else {
            state.bases.push(payload);
            state.activeBaseId = payload.id;
        }

        saveState(true);
        renderBaseSection();
        closeModal();
        showToast("已保存");
    } else if (modalState.type === "cartridge") {
        const title = document.getElementById("pd-f-title")?.value.trim() || "";
        if (!title) {
            showToast("请填写标题");
            return;
        }
        const theme = document.getElementById("pd-f-swatches")?.dataset.selected || "mint";
        const secretHidden = document.getElementById("pd-f-secret-seg")?.dataset.hidden !== "false";

        const payload = {
            id: modalState.editId || generateId("cart"),
            title,
            tag: document.getElementById("pd-f-tag")?.value.trim() || "",
            theme,
            background: document.getElementById("pd-f-background")?.value.trim() || "",
            relationship: document.getElementById("pd-f-relationship")?.value.trim() || "",
            extra: document.getElementById("pd-f-extra")?.value.trim() || "",
            secret: document.getElementById("pd-f-secret")?.value.trim() || "",
            secretHidden,
        };

        if (modalState.editId) {
            const idx = state.cartridges.findIndex((c) => c.id === modalState.editId);
            if (idx !== -1) state.cartridges[idx] = payload;
        } else {
            state.cartridges.push(payload);
        }

        saveState(true);
        renderBaseSection();
        renderIdentitySection(payload.id);
        closeModal();
        showToast("已保存");
    }
}

function handleModalDelete(btn) {
    if (!modalState.deleteArmed) {
        modalState.deleteArmed = true;
        btn.classList.add("is-confirm");
        btn.textContent = "确认删除";
        return;
    }

    if (modalState.type === "base" && modalState.editId) {
        state.bases = state.bases.filter((b) => b.id !== modalState.editId);
        if (state.activeBaseId === modalState.editId) {
            state.activeBaseId = state.bases[0]?.id ?? null;
        }
        saveState(true);
        renderBaseSection();
    } else if (modalState.type === "cartridge" && modalState.editId) {
        state.cartridges = state.cartridges.filter((c) => c.id !== modalState.editId);
        if (state.activeCartridgeId === modalState.editId) {
            state.activeCartridgeId = null;
        }
        saveState(true);
        renderBaseSection();
        renderIdentitySection();
    }

    closeModal();
    showToast("已删除");
}

/* ==========================================================================
   JSON 导入 / 导出
   ========================================================================== */
function exportBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const date = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `persona-deck-${date}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("已导出备份");
}

function triggerImportBackup() {
    const input = document.getElementById("pd-import-file");
    if (!input) return;
    input.value = "";
    input.click();
}

function handleImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        try {
            const parsed = JSON.parse(String(reader.result));
            state = sanitizeState(parsed);
            saveState(true);
            renderBaseSection();
            renderIdentitySection();
            showToast("导入成功");
        } catch {
            showToast("JSON 格式无效");
        }
    };
    reader.readAsText(file);
}

/* ==========================================================================
   主界面挂载与事件绑定
   ========================================================================== */
function mountPlugin() {
    const container = document.getElementById("PersonaManagement");
    if (!container) return false;
    if (document.getElementById("pd-root")) return true;

    // 1. 原生模式返回条
    const returnBar = document.createElement("div");
    returnBar.id = "pd-native-return";
    returnBar.style.display = "none";
    returnBar.innerHTML = `
        <span class="pd-native-label">原生人设面板</span>
        <button type="button" class="pd-return-btn" id="pd-back-to-deck">返回 Persona Deck</button>
    `;
    container.prepend(returnBar);

    returnBar.querySelector("#pd-back-to-deck").addEventListener("click", (e) => {
        e.stopPropagation();
        toggleNativeMode(false);
    });

    // 2. 插件主容器（弹窗挂载在其内部）
    const root = document.createElement("div");
    root.id = "pd-root";
    root.innerHTML = `
        <div class="pd-topbar">
            <div class="pd-brand">Persona Deck</div>
            <div class="pd-top-actions">
                <button type="button" class="pd-icon-btn" data-action="sync-native">同步原生人设</button>
                <button type="button" class="pd-icon-btn" data-action="import">导入</button>
                <button type="button" class="pd-icon-btn" data-action="export">导出</button>
                <button type="button" class="pd-icon-btn pd-native-toggle" data-action="toggle-native">原生面板</button>
            </div>
        </div>
        <div class="pd-base-wrap" id="pd-base-section"></div>
        <div class="pd-identity-wrap" id="pd-identity-section"></div>
        <input type="file" id="pd-import-file" accept=".json,application/json" style="display:none;" />
        <div id="pd-modal-backdrop">
            <div class="pd-modal" id="pd-modal-box"></div>
        </div>
    `;
    container.prepend(root);

    // 3. 拦截弹窗遮罩与弹窗本体的 click / mousedown / pointerdown，阻止酒馆抽屉误关
    const backdrop = root.querySelector("#pd-modal-backdrop");
    const modalBox = root.querySelector("#pd-modal-box");

    const stopBubble = (e) => {
        e.stopPropagation();
    };

    ["mousedown", "pointerdown", "click"].forEach((evtName) => {
        backdrop.addEventListener(evtName, stopBubble);
        modalBox.addEventListener(evtName, stopBubble);
    });

    backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) {
            closeModal();
        }
    });

    modalBox.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-modal-action]");
        if (!btn) return;
        const action = btn.dataset.modalAction;

        if (action === "close") {
            closeModal();
        } else if (action === "save") {
            handleModalSave();
        } else if (action === "delete") {
            handleModalDelete(btn);
        } else if (action === "pick-theme") {
            const color = btn.dataset.color;
            const wrap = document.getElementById("pd-f-swatches");
            if (wrap && color) {
                wrap.dataset.selected = color;
                wrap.querySelectorAll(".pd-swatch").forEach((s) => {
                    s.classList.toggle("is-selected", s.dataset.color === color);
                });
            }
        } else if (action === "set-secret") {
            const isHidden = btn.dataset.hidden === "true";
            const seg = document.getElementById("pd-f-secret-seg");
            if (seg) {
                seg.dataset.hidden = isHidden ? "true" : "false";
                seg.querySelectorAll(".pd-seg-btn").forEach((b) => {
                    b.classList.toggle("is-active", (b.dataset.hidden === "true") === isHidden);
                });
            }
        }
    });

    // 4. 导入文件监听
    const importInput = root.querySelector("#pd-import-file");
    importInput.addEventListener("click", stopBubble);
    importInput.addEventListener("change", () => {
        handleImportFile(importInput.files?.[0]);
    });

    // 5. 主视图点击委托
    root.addEventListener("click", (e) => {
        if (e.target.closest("#pd-modal-backdrop")) return;

        const actionEl = e.target.closest("[data-action]");
        if (actionEl) {
            e.stopPropagation();
            const action = actionEl.dataset.action;

            if (action === "toggle-native") {
                toggleNativeMode(true);
            } else if (action === "sync-native") {
                syncNativePersonas(false);
            } else if (action === "export") {
                exportBackup();
            } else if (action === "import") {
                triggerImportBackup();
            } else if (action === "new-base") {
                openModal("base", null);
            } else if (action === "edit-base") {
                if (state.activeBaseId) openModal("base", state.activeBaseId);
            } else if (action === "prev-base") {
                switchBase(-1);
            } else if (action === "next-base") {
                switchBase(1);
            } else if (action === "new-cartridge") {
                openModal("cartridge", null);
            } else if (action === "edit-cartridge") {
                openModal("cartridge", actionEl.dataset.id);
            } else if (action === "use-cartridge") {
                toggleActiveCartridge(actionEl.dataset.id);
            } else if (action === "unload-cartridge") {
                state.activeCartridgeId = null;
                saveState(true);
                renderBaseSection();
                refreshCartridgeActiveVisuals();
            } else if (action === "toggle-active-secret") {
                const cart = getActiveCartridge();
                if (cart) {
                    cart.secretHidden = cart.secretHidden === false;
                    saveState(true);
                    renderBaseSection();
                    renderIdentitySection(cart.id);
                }
            }
            return;
        }

        // 点击非居中卡片时平滑居中
        const slot = e.target.closest(".pd-card-slot");
        if (slot) {
            const idx = Number(slot.dataset.index);
            if (!Number.isNaN(idx) && idx !== currentCenterIndex) {
                scrollCarouselToIndex(idx, true);
            }
        }
    });

    applyNativeVisibility();
    renderBaseSection();
    renderIdentitySection();
    syncPersonaPrompt();

    return true;
}

function switchBase(delta) {
    if (state.bases.length <= 1) return;
    const idx = state.bases.findIndex((b) => b.id === state.activeBaseId);
    const nextIdx = (idx + delta + state.bases.length) % state.bases.length;
    state.activeBaseId = state.bases[nextIdx].id;
    saveState(true);
    renderBaseSection();
}

function toggleActiveCartridge(id) {
    if (!id) return;
    if (state.activeCartridgeId === id) {
        state.activeCartridgeId = null;
    } else {
        state.activeCartridgeId = id;
        pulseBaseSlotGlow();
    }
    saveState(true);
    renderBaseSection();
    refreshCartridgeActiveVisuals();
}

/* ==========================================================================
   初始化入口
   ========================================================================== */
jQuery(async () => {
    loadState();

    // 首次初始化底模库为空时，自动只读导入酒馆原生人设
    if (state.bases.length === 0) {
        syncNativePersonas(true);
    }

    if (!mountPlugin()) {
        const observer = new MutationObserver(() => {
            if (mountPlugin()) {
                observer.disconnect();
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (eventSource && event_types) {
        if (event_types.APP_READY) {
            eventSource.on(event_types.APP_READY, () => {
                if (state.bases.length === 0) {
                    syncNativePersonas(true);
                }
            });
        }
        if (event_types.GENERATION_STARTED) {
            eventSource.on(event_types.GENERATION_STARTED, syncPersonaPrompt);
        }
        if (event_types.CHAT_CHANGED) {
            eventSource.on(event_types.CHAT_CHANGED, syncPersonaPrompt);
        }
    }
});
