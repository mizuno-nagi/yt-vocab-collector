(() => {
  'use strict';

  const STORAGE_KEY_VOCAB = 'yt_vocab_list';
  const STORAGE_KEY_SETTINGS = 'yt_vocab_settings';

  const DEFAULT_SETTINGS = {
    enabled: true,
    requireAlt: false, // false = 直接单击收录；true = 按住 Alt + 单击收录
  };

  let settings = { ...DEFAULT_SETTINGS };
  let pointerDownPos = null;
  let toastHost = null;
  let toastEl = null;
  let toastTimer = null;

  // Load settings
  function loadSettings() {
    chrome.storage.local.get([STORAGE_KEY_SETTINGS], (res) => {
      if (res && res[STORAGE_KEY_SETTINGS]) {
        settings = { ...DEFAULT_SETTINGS, ...res[STORAGE_KEY_SETTINGS] };
      }
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY_SETTINGS]) {
      settings = { ...DEFAULT_SETTINGS, ...changes[STORAGE_KEY_SETTINGS].newValue };
    }
  });

  loadSettings();

  // --- Utility: Subtitle container detection (Zero DOM Mutation) ---

  const EXCLUDED_SELECTOR = [
    '.ytp-chrome-bottom',
    '.ytp-chrome-top',
    '.ytp-popup',
    '.ytp-settings-menu',
    '.ytp-panel',
    '.ytp-bezel',
    '.ytp-ce-element',
    'button',
    'a',
    'input',
    'textarea',
    'select',
  ].join(',');

  function isElementExcluded(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    try {
      if (el.matches && el.matches(EXCLUDED_SELECTOR)) return true;
    } catch (_) {
      // ignore selector errors on exotic nodes
    }
    return false;
  }

  function isKnownSubtitleNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;

    const id = typeof node.id === 'string' ? node.id.toLowerCase() : '';
    const cls = typeof node.className === 'string' ? node.className.toLowerCase() : '';
    const tag = typeof node.tagName === 'string' ? node.tagName.toLowerCase() : '';

    // 1. Immersive Translate (沉浸式翻译) YouTube subtitle nodes (both host & Shadow DOM)
    if (
      id.includes('immersive-translate-caption') ||
      id.includes('immersive-translate-subtitle') ||
      cls.includes('imt-caption') ||
      cls.includes('imt-subtitle') ||
      cls.includes('immersive-translate-subtitle') ||
      cls.includes('immersive-translate-target-wrapper') ||
      tag.includes('immersive-translate')
    ) {
      return true;
    }

    // 2. YouTube native subtitle nodes
    if (
      cls.includes('ytp-caption-segment') ||
      cls.includes('caption-window') ||
      cls.includes('ytp-caption-window-container') ||
      cls.includes('captions-text')
    ) {
      return true;
    }

    // 3. Generic bilingual subtitle plugins (Dualsub, Language Reactor, Trancy, etc.)
    if (
      (cls.includes('subtitle') || cls.includes('caption') || id.includes('subtitle') || id.includes('caption')) &&
      !cls.includes('ytp-subtitles-button') &&
      !cls.includes('button')
    ) {
      return true;
    }

    return false;
  }

  /**
   * Inspect composedPath() (which pierces open Shadow DOMs like Immersive Translate)
   * to verify the click landed on a subtitle element inside the video player.
   */
  function findSubtitleContext(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (!path.length) return null;

    let subtitleContainer = null;
    let deepestElement = null;
    let insidePlayer = false;
    const shadowRoots = [];

    for (const node of path) {
      if (node instanceof ShadowRoot) {
        shadowRoots.push(node);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;

      if (!deepestElement) {
        deepestElement = node;
      }

      if (isElementExcluded(node)) {
        // Clicked on a player control button or link, never intercept
        return null;
      }

      if (
        node.id === 'movie_player' ||
        node.id === 'shorts-player' ||
        (typeof node.className === 'string' && node.className.includes('html5-video-player'))
      ) {
        insidePlayer = true;
      }

      if (!subtitleContainer && isKnownSubtitleNode(node)) {
        subtitleContainer = node;
      }
    }

    if (!subtitleContainer) return null;

    // Find the broadest subtitle window container for full sentence extraction
    let windowContainer = subtitleContainer;
    for (const node of path) {
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const id = typeof node.id === 'string' ? node.id.toLowerCase() : '';
      const cls = typeof node.className === 'string' ? node.className.toLowerCase() : '';
      if (
        cls.includes('imt-caption-window') ||
        cls.includes('imt-caption-container') ||
        id.includes('immersive-translate-caption') ||
        cls.includes('caption-window') ||
        cls.includes('ytp-caption-window-container')
      ) {
        windowContainer = node;
        break;
      }
    }

    // Must be inside player OR explicitly an Immersive Translate subtitle host
    const isImt =
      (windowContainer.id || '').toLowerCase().includes('immersive-translate') ||
      (typeof windowContainer.className === 'string' &&
        windowContainer.className.toLowerCase().includes('imt-caption'));

    if (!insidePlayer && !isImt) return null;

    return {
      deepestElement,
      subtitleContainer,
      windowContainer,
      shadowRoots,
    };
  }

  // --- Utility: Zero-DOM-Mutation Word Hit-Testing ---

  const ENGLISH_WORD_RE = /[A-Za-z]+(?:['’\-][A-Za-z]+)*/g;

  function pointInRect(x, y, rect, pad = 3) {
    if (!rect || (rect.width === 0 && rect.height === 0)) return false;
    return (
      x >= rect.left - pad &&
      x <= rect.right + pad &&
      y >= rect.top - pad &&
      y <= rect.bottom + pad
    );
  }

  function findWordInElementByRange(rootEl, clientX, clientY) {
    if (!rootEl) return null;
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let textNode;

    while ((textNode = walker.nextNode())) {
      const text = textNode.nodeValue;
      if (!text || !/[A-Za-z]/.test(text)) continue;

      range.selectNodeContents(textNode);
      const nodeRects = range.getClientRects();
      let insideNode = false;
      for (const r of nodeRects) {
        if (pointInRect(clientX, clientY, r, 4)) {
          insideNode = true;
          break;
        }
      }
      if (!insideNode) continue;

      ENGLISH_WORD_RE.lastIndex = 0;
      let match;
      while ((match = ENGLISH_WORD_RE.exec(text)) !== null) {
        const start = match.index;
        const end = start + match[0].length;
        range.setStart(textNode, start);
        range.setEnd(textNode, end);
        const wordRects = range.getClientRects();
        for (const wr of wordRects) {
          if (pointInRect(clientX, clientY, wr, 3)) {
            return {
              rawWord: match[0],
              textNode,
            };
          }
        }
      }
    }

    return null;
  }

  function extractWordAtPoint(ctx, clientX, clientY) {
    // Primary: pure Range hit-test on deepestElement (100% Shadow DOM safe, zero DOM mutation)
    let hit = findWordInElementByRange(ctx.deepestElement, clientX, clientY);
    if (!hit && ctx.subtitleContainer !== ctx.deepestElement) {
      hit = findWordInElementByRange(ctx.subtitleContainer, clientX, clientY);
    }

    // Secondary fallback: caretPositionFromPoint with shadowRoots (Chrome 128+)
    if (!hit && typeof document.caretPositionFromPoint === 'function') {
      try {
        const pos = document.caretPositionFromPoint(clientX, clientY, {
          shadowRoots: ctx.shadowRoots,
        });
        if (pos && pos.offsetNode && pos.offsetNode.nodeType === Node.TEXT_NODE) {
          const text = pos.offsetNode.nodeValue || '';
          const offset = pos.offset;
          ENGLISH_WORD_RE.lastIndex = 0;
          let match;
          while ((match = ENGLISH_WORD_RE.exec(text)) !== null) {
            if (offset >= match.index && offset <= match.index + match[0].length) {
              const range = document.createRange();
              range.setStart(pos.offsetNode, match.index);
              range.setEnd(pos.offsetNode, match.index + match[0].length);
              const rects = range.getClientRects();
              for (const r of rects) {
                if (pointInRect(clientX, clientY, r, 5)) {
                  hit = { rawWord: match[0], textNode: pos.offsetNode };
                  break;
                }
              }
              if (hit) break;
            }
          }
        }
      } catch (_) {
        // ignore unsupported option signature
      }
    }

    return hit;
  }

  function cleanWord(raw) {
    return raw
      .replace(/’/g, "'")
      .replace(/^['\-]+|['\-]+$/g, '')
      .trim();
  }

  // --- Utility: Sentence & Bilingual Translation Extraction ---

  function hasCJK(str) {
    return /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(str);
  }

  function hasLatin(str) {
    return /[A-Za-z]/.test(str);
  }

  function collectTextBlocks(root) {
    const blocks = [];
    if (!root) return blocks;

    // If root is a shadow host, step into its open shadowRoot
    const targetRoot = root.shadowRoot || root;
    const walker = document.createTreeWalker(targetRoot, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (parent) {
        const style = window.getComputedStyle(parent);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
      }
      const txt = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (txt) blocks.push(txt);
    }
    return blocks;
  }

  function extractSentenceAndTranslation(ctx, clickedTextNode) {
    const blocks = collectTextBlocks(ctx.windowContainer);

    const englishParts = [];
    const translationParts = [];

    for (const part of blocks) {
      if (hasCJK(part) && !hasLatin(part)) {
        translationParts.push(part);
      } else if (hasLatin(part)) {
        // If a single block mixes CJK and English (rare), check ratio
        const cjkCount = (part.match(/[\u4e00-\u9fff]/g) || []).length;
        const latinCount = (part.match(/[A-Za-z]/g) || []).length;
        if (cjkCount > latinCount) {
          translationParts.push(part);
        } else {
          englishParts.push(part);
        }
      }
    }

    let sentence = englishParts.join(' ').replace(/\s+/g, ' ').trim();
    if (!sentence && clickedTextNode && clickedTextNode.nodeValue) {
      sentence = clickedTextNode.nodeValue.replace(/\s+/g, ' ').trim();
    }

    const translation = translationParts.join(' ').replace(/\s+/g, ' ').trim();
    return { sentence, translation };
  }

  // --- Utility: Video Metadata & Timestamp URL ---

  function formatVideoTime(totalSeconds) {
    const sec = Math.max(0, Math.floor(totalSeconds || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function getVideoInfo() {
    const video =
      document.querySelector('video.html5-main-video') ||
      document.querySelector('video');
    const currentSeconds = video && Number.isFinite(video.currentTime)
      ? Math.floor(video.currentTime)
      : 0;

    const urlObj = new URL(window.location.href);
    let jumpUrl = window.location.href;

    const watchId = urlObj.searchParams.get('v');
    if (watchId) {
      jumpUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(watchId)}&t=${currentSeconds}s`;
    } else if (urlObj.pathname.startsWith('/shorts/')) {
      const shortsId = urlObj.pathname.split('/')[2];
      if (shortsId) {
        jumpUrl = `https://www.youtube.com/shorts/${encodeURIComponent(shortsId)}`;
      }
    }

    const titleEl =
      document.querySelector('h1.ytd-watch-metadata yt-formatted-string') ||
      document.querySelector('#title h1 yt-formatted-string') ||
      document.querySelector('ytd-reel-video-renderer[is-active] h2');

    let videoTitle = titleEl ? titleEl.textContent.trim() : '';
    if (!videoTitle) {
      videoTitle = document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube\s*$/, '').trim();
    }

    return {
      videoTitle: videoTitle || 'YouTube Video',
      videoTimeSec: currentSeconds,
      videoTimeStr: formatVideoTime(currentSeconds),
      url: jumpUrl,
    };
  }

  function formatCollectedAt(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  // --- Utility: Silent Toast (Fullscreen-safe Shadow DOM) ---

  function ensureToast() {
    const mountTarget = document.fullscreenElement || document.body;
    if (!mountTarget) return null;

    if (!toastHost) {
      toastHost = document.createElement('div');
      toastHost.id = 'yt-vocab-toast-host';
      toastHost.style.cssText =
        'position:fixed;top:20px;right:24px;z-index:2147483647;pointer-events:none;';
      const shadow = toastHost.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          .toast {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 8px 14px;
            border-radius: 999px;
            background: rgba(15, 23, 42, 0.88);
            color: #f8fafc;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            font-size: 13px;
            font-weight: 500;
            line-height: 1.3;
            box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
            border: 1px solid rgba(255, 255, 255, 0.14);
            backdrop-filter: blur(8px);
            opacity: 0;
            transform: translateY(-6px);
            transition: opacity 0.18s ease, transform 0.18s ease;
            pointer-events: none;
          }
          .toast.show {
            opacity: 1;
            transform: translateY(0);
          }
          .dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background: #34d399;
            flex-shrink: 0;
          }
          .dot.repeat {
            background: #fbbf24;
          }
          .word {
            color: #93c5fd;
            font-weight: 700;
          }
          .meta {
            color: #cbd5e1;
            font-size: 12px;
          }
        </style>
        <div class="toast" role="status" aria-live="polite">
          <span class="dot"></span>
          <span class="label"></span>
        </div>
      `;
      toastEl = shadow.querySelector('.toast');
    }

    if (toastHost.parentNode !== mountTarget) {
      mountTarget.appendChild(toastHost);
    }

    return toastEl;
  }

  function showSilentToast(word, videoTimeStr, isRepeat, count) {
    const el = ensureToast();
    if (!el) return;

    const dot = el.querySelector('.dot');
    const label = el.querySelector('.label');
    dot.className = isRepeat ? 'dot repeat' : 'dot';

    const prefix = isRepeat ? `已更新 (×${count})` : '已收录';
    label.innerHTML = '';
    label.appendChild(document.createTextNode(`${prefix}: `));
    const wordSpan = document.createElement('span');
    wordSpan.className = 'word';
    wordSpan.textContent = word;
    label.appendChild(wordSpan);

    const metaSpan = document.createElement('span');
    metaSpan.className = 'meta';
    metaSpan.textContent = ` · ${videoTimeStr}`;
    label.appendChild(metaSpan);

    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
    }, 1800);
  }

  // --- Storage Save ---

  function saveWordEntry(rawWord, sentence, translation, videoInfo) {
    const normalized = rawWord.toLowerCase();
    const now = new Date();
    const collectedAt = formatCollectedAt(now);
    const collectedTs = now.getTime();

    chrome.storage.local.get([STORAGE_KEY_VOCAB], (res) => {
      const list = Array.isArray(res && res[STORAGE_KEY_VOCAB]) ? res[STORAGE_KEY_VOCAB] : [];
      const existingIdx = list.findIndex((item) => item.key === normalized);

      if (existingIdx !== -1) {
        const existing = list[existingIdx];
        const updated = {
          ...existing,
          word: existing.word || rawWord,
          sentence: sentence || existing.sentence,
          translation: translation || existing.translation,
          videoTitle: videoInfo.videoTitle,
          videoTimeSec: videoInfo.videoTimeSec,
          videoTimeStr: videoInfo.videoTimeStr,
          url: videoInfo.url,
          collectedAt,
          collectedTs,
          count: (existing.count || 1) + 1,
        };
        list.splice(existingIdx, 1);
        list.unshift(updated);
        chrome.storage.local.set({ [STORAGE_KEY_VOCAB]: list }, () => {
          showSilentToast(updated.word, videoInfo.videoTimeStr, true, updated.count);
        });
      } else {
        const entry = {
          id: `${collectedTs}_${Math.random().toString(36).slice(2, 8)}`,
          key: normalized,
          word: rawWord,
          sentence,
          translation,
          videoTitle: videoInfo.videoTitle,
          videoTimeSec: videoInfo.videoTimeSec,
          videoTimeStr: videoInfo.videoTimeStr,
          url: videoInfo.url,
          collectedAt,
          collectedTs,
          count: 1,
        };
        list.unshift(entry);
        chrome.storage.local.set({ [STORAGE_KEY_VOCAB]: list }, () => {
          showSilentToast(entry.word, videoInfo.videoTimeStr, false, 1);
        });
      }
    });
  }

  // --- Event Listeners (Capture Phase, Non-Invasive) ---

  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      pointerDownPos = { x: e.clientX, y: e.clientY, t: Date.now() };
    },
    true
  );

  window.addEventListener(
    'click',
    (e) => {
      if (!settings.enabled) return;
      if (e.button !== 0) return;
      if (settings.requireAlt && !e.altKey) return;

      // Ignore drag gestures (preserves Immersive Translate subtitle dragging)
      if (pointerDownPos) {
        const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
        if (dist > 6) return;
      }

      // Ignore double/triple clicks so native selection / 划词翻译 still works
      if (e.detail > 1) return;

      const ctx = findSubtitleContext(e);
      if (!ctx) return;

      const hit = extractWordAtPoint(ctx, e.clientX, e.clientY);
      if (!hit) return;

      const word = cleanWord(hit.rawWord);
      if (!word || word.length < 2) return;

      // Intercept click so YouTube does NOT pause/play the video
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const { sentence, translation } = extractSentenceAndTranslation(ctx, hit.textNode);
      const videoInfo = getVideoInfo();
      saveWordEntry(word, sentence, translation, videoInfo);
    },
    true
  );
})();
