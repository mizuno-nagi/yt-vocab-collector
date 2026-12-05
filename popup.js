(() => {
  'use strict';

  const STORAGE_KEY_VOCAB = 'yt_vocab_list';
  const STORAGE_KEY_SETTINGS = 'yt_vocab_settings';

  const vocabListEl = document.getElementById('vocabList');
  const wordCountEl = document.getElementById('wordCount');
  const searchInput = document.getElementById('searchInput');
  const toggleEnabled = document.getElementById('toggleEnabled');
  const toggleAlt = document.getElementById('toggleAlt');
  const exportCsvBtn = document.getElementById('exportCsvBtn');
  const exportJsonBtn = document.getElementById('exportJsonBtn');
  const clearAllBtn = document.getElementById('clearAllBtn');

  let allVocab = [];
  let clearConfirmPending = false;
  let clearTimer = null;

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function renderSentenceWithHighlight(container, sentence, word) {
    container.textContent = '';
    if (!sentence) return;
    if (!word) {
      container.textContent = sentence;
      return;
    }
    const re = new RegExp(`(${escapeRegExp(word)})`, 'ig');
    const parts = sentence.split(re);
    for (const part of parts) {
      if (part.toLowerCase() === word.toLowerCase()) {
        const mark = document.createElement('mark');
        mark.textContent = part;
        container.appendChild(mark);
      } else {
        container.appendChild(document.createTextNode(part));
      }
    }
  }

  function renderList() {
    const q = searchInput.value.trim().toLowerCase();
    const filtered = q
      ? allVocab.filter(
          (item) =>
            (item.word || '').toLowerCase().includes(q) ||
            (item.sentence || '').toLowerCase().includes(q) ||
            (item.translation || '').toLowerCase().includes(q) ||
            (item.videoTitle || '').toLowerCase().includes(q)
        )
      : allVocab;

    wordCountEl.textContent = `${allVocab.length} 词`;
    vocabListEl.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent =
        allVocab.length === 0
          ? '还没有收录生词。\n打开任意带英文字幕的 YouTube 视频（支持原生字幕与沉浸式翻译双语字幕），直接单击生词即可静默收录。'
          : '没有找到匹配的生词记录。';
      vocabListEl.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of filtered) {
      const card = document.createElement('article');
      card.className = 'card';

      const top = document.createElement('div');
      top.className = 'card-top';

      const wordGroup = document.createElement('div');
      wordGroup.className = 'word-group';

      const wordText = document.createElement('span');
      wordText.className = 'word-text';
      wordText.textContent = item.word;
      wordGroup.appendChild(wordText);

      if (item.count && item.count > 1) {
        const pill = document.createElement('span');
        pill.className = 'count-pill';
        pill.textContent = `×${item.count}`;
        wordGroup.appendChild(pill);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'delete-btn';
      delBtn.title = '删除此词';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => deleteWord(item.id));

      top.appendChild(wordGroup);
      top.appendChild(delBtn);
      card.appendChild(top);

      if (item.sentence) {
        const sentenceEl = document.createElement('div');
        sentenceEl.className = 'sentence';
        renderSentenceWithHighlight(sentenceEl, item.sentence, item.word);
        card.appendChild(sentenceEl);
      }

      if (item.translation) {
        const transEl = document.createElement('div');
        transEl.className = 'translation';
        transEl.textContent = item.translation;
        card.appendChild(transEl);
      }

      const meta = document.createElement('div');
      meta.className = 'meta-row';

      const link = document.createElement('a');
      link.className = 'video-link';
      link.href = item.url || '#';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = `${item.videoTitle || ''} (${item.videoTimeStr || '00:00'})`;
      link.textContent = `▶ ${item.videoTimeStr || '00:00'} · ${item.videoTitle || 'YouTube'}`;

      const timeEl = document.createElement('span');
      timeEl.className = 'collected-time';
      timeEl.textContent = (item.collectedAt || '').slice(5, 16);

      meta.appendChild(link);
      meta.appendChild(timeEl);
      card.appendChild(meta);

      fragment.appendChild(card);
    }

    vocabListEl.appendChild(fragment);
  }

  function deleteWord(id) {
    allVocab = allVocab.filter((item) => item.id !== id);
    chrome.storage.local.set({ [STORAGE_KEY_VOCAB]: allVocab }, renderList);
  }

  function saveSettings() {
    chrome.storage.local.set({
      [STORAGE_KEY_SETTINGS]: {
        enabled: toggleEnabled.checked,
        requireAlt: toggleAlt.checked,
      },
    });
  }

  function csvEscape(value) {
    const str = String(value ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function getDateStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  exportCsvBtn.addEventListener('click', () => {
    if (!allVocab.length) return;
    const headers = [
      'word',
      'sentence',
      'translation',
      'video_title',
      'video_time',
      'url',
      'collected_at',
      'count',
    ];
    const rows = [headers.join(',')];
    for (const item of allVocab) {
      rows.push(
        [
          item.word,
          item.sentence,
          item.translation,
          item.videoTitle,
          item.videoTimeStr,
          item.url,
          item.collectedAt,
          item.count || 1,
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    // UTF-8 BOM for clean Excel / Anki import
    downloadFile('\uFEFF' + rows.join('\r\n'), `youtube-vocab-${getDateStamp()}.csv`, 'text/csv;charset=utf-8;');
  });

  exportJsonBtn.addEventListener('click', () => {
    if (!allVocab.length) return;
    downloadFile(
      JSON.stringify(allVocab, null, 2),
      `youtube-vocab-${getDateStamp()}.json`,
      'application/json;charset=utf-8;'
    );
  });

  clearAllBtn.addEventListener('click', () => {
    if (!allVocab.length) return;
    if (!clearConfirmPending) {
      clearConfirmPending = true;
      clearAllBtn.textContent = '确认清空?';
      clearTimer = setTimeout(() => {
        clearConfirmPending = false;
        clearAllBtn.textContent = '清空';
      }, 3000);
      return;
    }
    clearTimeout(clearTimer);
    clearConfirmPending = false;
    clearAllBtn.textContent = '清空';
    allVocab = [];
    chrome.storage.local.set({ [STORAGE_KEY_VOCAB]: [] }, renderList);
  });

  searchInput.addEventListener('input', renderList);
  toggleEnabled.addEventListener('change', saveSettings);
  toggleAlt.addEventListener('change', saveSettings);

  // Initialize
  chrome.storage.local.get([STORAGE_KEY_VOCAB, STORAGE_KEY_SETTINGS], (res) => {
    allVocab = Array.isArray(res && res[STORAGE_KEY_VOCAB]) ? res[STORAGE_KEY_VOCAB] : [];
    const savedSettings = (res && res[STORAGE_KEY_SETTINGS]) || {};
    toggleEnabled.checked = savedSettings.enabled !== false;
    toggleAlt.checked = Boolean(savedSettings.requireAlt);
    renderList();
  });
})();
