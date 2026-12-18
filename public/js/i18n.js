// Translation engine. English is the source language; Korean / Japanese / Chinese come from the
// dictionaries in dict-*.js:  CARE.DICT['English text'] = ['한국어', '日本語', '中文'].
// Any text without an entry simply stays in English. Text with numbers uses CARE.PATTERNS.
(function () {
  'use strict';
  const CARE = window.CARE;
  const DICT = (CARE.DICT = {});
  const PATTERNS = (CARE.PATTERNS = []); // [RegExp, [ko, ja, zh]]  - $1, $2 are the captured values
  const IDX = { ko: 0, ja: 1, zh: 2 };

  CARE.add = obj => Object.assign(DICT, obj);
  CARE.addPattern = (re, ko, ja, zh) => PATTERNS.push([re, [ko, ja, zh]]);

  function tr(raw) {
    const lang = CARE.lang;
    if (lang === 'en' || typeof raw !== 'string') return raw;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
    const core = m[2];
    if (!core) return raw;
    let out = null;
    const d = DICT[core];
    if (d && d[IDX[lang]]) out = d[IDX[lang]];
    else {
      for (const [re, tpl] of PATTERNS) {
        if (re.test(core)) { out = core.replace(re, tpl[IDX[lang]]); break; }
      }
    }
    return out === null ? raw : m[1] + out + m[3];
  }

  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'NOSCRIPT']);
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

  function applyEl(el) {
    for (const a of ATTRS) {
      const v = el.getAttribute && el.getAttribute(a);
      if (v) { const t = tr(v); if (t !== v) el.setAttribute(a, t); }
    }
  }

  function applyNode(n) {
    if (CARE.lang === 'en' || !n) return;
    if (n.nodeType === 3) {
      if (n.parentNode && SKIP.has(n.parentNode.nodeName)) return;
      const t = tr(n.nodeValue);
      if (t !== n.nodeValue) n.nodeValue = t;
      return;
    }
    if (n.nodeType !== 1) return;
    applyEl(n);
    if (SKIP.has(n.nodeName)) return;
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: x => (x.nodeType === 1 && SKIP.has(x.nodeName) && (applyEl(x), true)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    let x;
    while ((x = w.nextNode())) {
      if (x.nodeType === 3) { const t = tr(x.nodeValue); if (t !== x.nodeValue) x.nodeValue = t; }
      else applyEl(x);
    }
  }

  CARE.i18n = { t: tr, apply: applyNode };

  new MutationObserver(muts => {
    if (CARE.lang === 'en') return;
    for (const m of muts) for (const n of m.addedNodes) applyNode(n);
  }).observe(document.body, { childList: true, subtree: true });

  document.documentElement.lang = CARE.lang;
})();
