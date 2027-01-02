(() => {
  const DATA = window.PRACTICE_DATA;
  const Sokphah = window.Sokphah;
  const SETTINGS_KEY = "taigi-practice-settings-v2";
  const PROGRESS_KEY = "taigi-practice-keys";
  const MIN_START_KEYS = 6;
  const MIN_START_WORDS = 30;
  const MIN_SAMPLES = 5;
  const SPEED_SMOOTHING = 0.2;
  const MAX_KEY_INTERVAL_MS = 2000;
  const DEFAULT_TARGET = 50;
  const LESSON_MAX_WORDS = 8;
  const LESSON_MIN_WORDS = 4;
  const LESSON_SYLLABLES = 24;
  // 單音節詞干焦收真的高頻詞；門檻佮 build-practice-data.mjs 一致。
  // 詞數不足的項目才會再用 DATA.rareMono。
  const MONO_MIN_FREQ = Number(DATA.monoMinFreq) || 2000;

  const TONE_COMBINING_MARKS = {
    "\u0301": 2,
    "\u0300": 3,
    "\u0302": 5,
    "\u030C": 6,
    "\u0306": 6,
    "\u0304": 7,
    "\u030D": 8,
    "\u030B": 9,
  };
  // 台語齒盤 Telex：1/4=x、2/8=v、3=y、5=d、7=w、9=q
  const TELEX_TONE_LETTERS = { 1: "x", 2: "v", 3: "y", 4: "x", 5: "d", 7: "w", 8: "v", 9: "q" };
  const TONE_MARK_STRIP_RE = /[\u0300\u0301\u0302\u0304\u0306\u030B\u030C\u030D]/g;
  // 羅馬字的音節袂用這寡字母收尾，看著就是已經拍落去的調號
  const TONE_CODE_END_RE = /[0-9xvydwq]$/;
  const KEY_RE = /[a-z0-9]/;
  // [逐逝的齒, 向正爿徙幾齒闊]
  const KEYBOARD_ROWS = [
    ["1234567890", 0],
    ["qwertyuiop", 0.4],
    ["asdfghjkl", 0.65],
    ["zxcvbnm", 1.15],
  ];
  const CODE_RE = /^[a-z0-9][a-z0-9 -]*$/;
  const TAILO_INITIALS = ["tsh", "ts", "ph", "th", "kh", "ng", "p", "b", "m", "t", "n", "l", "k", "g", "h", "s", "j"];
  const POJ_INITIALS = ["chh", "ch", "ph", "th", "kh", "ng", "p", "b", "m", "t", "n", "l", "k", "g", "h", "s", "j"];
  const SYLLABIC_RE = /^(m|mh|ng|ngh)$/;

  function countSyllables(roman) {
    return roman.split(/--+|-+|\s+/).filter((part) => /\p{L}/u.test(part)).length;
  }

  function countKeys(code) {
    let count = 0;
    for (const ch of code) if (KEY_RE.test(ch)) count += 1;
    return count;
  }

  function syllableBase(syllable) {
    return syllable
      .normalize("NFD")
      .replace(/\u0131/g, "i")
      .replace(TONE_MARK_STRIP_RE, "")
      .normalize("NFC")
      .toLowerCase()
      .replace(/hⁿ/g, "ⁿh")
      .replace(/o\u0358/g, "oo")
      .replace(/ⁿ/g, "nn");
  }

  /** 滑台語一个音節拆做聲母佮韻母。零聲母、鼻音韻干焦算韻母。 */
  function splitInitialFinal(base, sys) {
    if (SYLLABIC_RE.test(base)) return { initial: "", final: base };
    const initials = sys === "poj" ? POJ_INITIALS : TAILO_INITIALS;
    const initial = initials.find((key) => base.startsWith(key)) || "";
    const final = base.slice(initial.length);
    if (!final) return { initial: "", final: base };
    return { initial, final };
  }

  function romanUnits(roman, sys) {
    const units = [];
    for (const token of roman.normalize("NFC").split(/(\s+|-+)/)) {
      if (!/\p{L}/u.test(token)) continue;
      const { initial, final } = splitInitialFinal(syllableBase(token), sys);
      if (initial) units.push(initial);
      if (final) units.push(final);
    }
    return units;
  }

  function unitSpans(code, units) {
    const spans = [];
    let cursor = 0;
    for (const key of units) {
      const start = code.indexOf(key, cursor);
      if (start < 0) return [];
      spans.push({ key, start, end: start + key.length });
      cursor = start + key.length;
    }
    return spans;
  }

  function wordStrokeCount(word) {
    return word.units ? word.units.length : countKeys(word.code);
  }

  /**
   * 一个音節的理論輸入碼。complete 為 false 表示這个音節可能猶咧拍，
   * 無調符就先莫補第一、四聲的調號。
   */
  function syllableCode(syllable, method, complete) {
    const nfd = syllable.normalize("NFD").replace(/\u0131/g, "i");
    let tone = 0;
    for (const ch of nfd) {
      if (TONE_COMBINING_MARKS[ch]) {
        tone = TONE_COMBINING_MARKS[ch];
        break;
      }
    }
    const base = nfd
      .replace(TONE_MARK_STRIP_RE, "")
      .normalize("NFC")
      .toLowerCase()
      .replace(/hⁿ/g, "ⁿh")
      .replace(/o\u0358/g, "oo")
      .replace(/ⁿ/g, "nn");
    if (TONE_CODE_END_RE.test(base)) return base;
    if (!tone && !complete) return base;
    if (!tone) tone = /[ptkh]$/.test(base) ? 4 : 1;
    return base + (method === "numeric" ? String(tone) : TELEX_TONE_LETTERS[tone] || "");
  }

  function romanToCode(text, method, finalize = true) {
    const tokens = text.normalize("NFC").split(/(\s+|-+)/);
    return tokens
      .map((token, index) => {
        if (/^\s+$/.test(token)) return " ";
        if (!/\p{L}/u.test(token)) return token.toLowerCase();
        return syllableCode(token, method, finalize || index < tokens.length - 1);
      })
      .join("");
  }

  const combos = new Map();

  function comboOf(sys, method) {
    const id = `${sys}-${method}`;
    if (combos.has(id)) return combos.get(id);
    const words = [];
    const rareWords = [];
    const freq = new Map();
    const slide = method === "slide";
    const readWord = ([hanji, tailo, poj, wordFreq = 0]) => {
      const roman = sys === "poj" ? poj : tailo;
      const syllables = countSyllables(roman);
      const freqValue = Number(wordFreq) || 0;
      const code =
        method === "sokphah"
          ? Sokphah.encodeText(roman)
          : romanToCode(roman, slide ? "numeric" : method);
      if (!code || !CODE_RE.test(code) || countKeys(code) === 0) return null;
      // 滑台語照聲韻算，速拍照齒的功能算，其他照齒算
      const ownUnits = slide
        ? romanUnits(roman, sys)
        : method === "sokphah"
          ? Sokphah.textUnits(roman)
          : null;
      const units = ownUnits || [...code].filter((ch) => KEY_RE.test(ch));
      if (units.length === 0) return null;
      return {
        hanji,
        roman,
        code,
        freq: freqValue,
        weight: wordWeight(freqValue),
        keys: [...new Set(units)],
        units: ownUnits,
        syllables,
      };
    };
    for (const entry of DATA.words) {
      const word = readWord(entry);
      if (!word) continue;
      if (word.syllables < 2 && word.freq < MONO_MIN_FREQ) continue;
      for (const key of word.units || [...word.code].filter((ch) => KEY_RE.test(ch))) {
        freq.set(key, (freq.get(key) || 0) + 1);
      }
      words.push(word);
    }
    const order = [...freq.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([key]) => ({ key }));
    // 滑台語的 tsh／chh 愛掰才拍會著，佮直接點擊的 p 對調，起步先練較簡單的聲母。
    if (slide) {
      const swipeInitial = sys === "poj" ? "chh" : "tsh";
      const swipeAt = order.findIndex(({ key }) => key === swipeInitial);
      const tapAt = order.findIndex(({ key }) => key === "p");
      if (swipeAt >= 0 && tapAt >= 0) {
        [order[swipeAt], order[tapAt]] = [order[tapAt], order[swipeAt]];
      }
    }
    const rank = new Map(order.map(({ key }, index) => [key, index]));
    const cover = new Array(order.length).fill(0);
    for (const word of words) {
      word.maxRank = Math.max(...word.keys.map((key) => rank.get(key)));
      cover[word.maxRank] += 1;
    }
    // 低頻單音節無影響解鎖順序，干焦佇某一个項目詞數不足的時陣補入去。
    for (const entry of DATA.rareMono || []) {
      const word = readWord(entry);
      if (!word || word.syllables !== 1) continue;
      if (word.keys.some((key) => !rank.has(key))) continue;
      word.maxRank = Math.max(...word.keys.map((key) => rank.get(key)));
      rareWords.push(word);
    }
    let startKeys = Math.min(MIN_START_KEYS, order.length);
    let available = cover.slice(0, startKeys).reduce((sum, n) => sum + n, 0);
    while (startKeys < order.length && available < MIN_START_WORDS) {
      available += cover[startKeys];
      startKeys += 1;
    }
    const combo = { id, order, cover, words, rareWords, startKeys };
    combos.set(id, combo);
    return combo;
  }

  function loadJson(key) {
    try {
      return JSON.parse(localStorage.getItem(key)) || {};
    } catch {
      return {};
    }
  }

  const state = {
    settings: loadJson(SETTINGS_KEY),
    progress: loadJson(PROGRESS_KEY),
    lesson: null,
    focus: null,
    track: null,
    startedAt: null,
    finished: false,
    composing: false,
    // 已經拍著的詞，佇輸入框頭前這段文字袂使閣改
    locked: "",
    lastValue: "",
    customEdit: "unlock",
  };

  const els = {
    summary: document.getElementById("settingsSummary"),
    note: document.getElementById("levelNote"),
    systemSelect: document.getElementById("systemSelect"),
    methodSelect: document.getElementById("methodSelect"),
    inputSelect: document.getElementById("inputSelect"),
    modeSelect: document.getElementById("modeSelect"),
    hintSelect: document.getElementById("hintSelect"),
    targetRange: document.getElementById("targetRange"),
    targetValue: document.getElementById("targetValue"),
    targetDown: document.getElementById("targetDown"),
    targetUp: document.getElementById("targetUp"),
    keyTiles: document.getElementById("keyTiles"),
    customKeys: document.getElementById("customKeys"),
    customUnlockBtn: document.getElementById("customUnlockBtn"),
    customFocusBtn: document.getElementById("customFocusBtn"),
    customAllBtn: document.getElementById("customAllBtn"),
    customNoneBtn: document.getElementById("customNoneBtn"),
    customClearFocusBtn: document.getElementById("customClearFocusBtn"),
    line: document.getElementById("lessonLine"),
    input: document.getElementById("lessonInput"),
    banner: document.getElementById("lessonBanner"),
    nextHint: document.getElementById("nextHint"),
    confirmHint: document.getElementById("confirmHint"),
    nextBtn: document.getElementById("nextBtn"),
    reset: document.getElementById("resetBtn"),
    keyTip: document.createElement("div"),
  };
  els.keyTip.className = "key-tooltip";
  els.keyTip.hidden = true;
  els.keyTip.setAttribute("role", "tooltip");
  els.keyTip.setAttribute("aria-hidden", "true");
  document.body.appendChild(els.keyTip);

  function system() {
    return els.systemSelect.value === "poj" ? "poj" : "tailo";
  }

  function method() {
    const value = els.methodSelect.value;
    return ["telex", "slide", "sokphah"].includes(value) ? value : "numeric";
  }

  function toneMethod() {
    return method() === "telex" ? "telex" : "numeric";
  }

  function isSokphah() {
    return method() === "sokphah";
  }

  function isSlide() {
    return method() === "slide";
  }

  function inputMode() {
    const value = els.inputSelect.value;
    return value === "hanji" || value === "code" ? value : "roman";
  }

  function practiceMode() {
    const value = els.modeSelect.value;
    return value === "all" || value === "custom" ? value : "unlock";
  }

  function isCustom() {
    return practiceMode() === "custom";
  }

  function comboId() {
    return `${system()}-${method()}`;
  }

  function practiceNames() {
    return {
      system: system() === "poj" ? "白話字" : "台羅",
      method: { slide: "滑台語", telex: "Telex", sokphah: "速拍" }[method()] || "數字調",
      input: { hanji: "拍漢字", code: "拍輸入碼" }[inputMode()] || "拍羅馬字",
    };
  }

  function allComboKeys(current) {
    return current.order.map(({ key }) => key);
  }

  /** 練習單位寫予人看的名，譬如速拍的「s:ang」寫做「s -ang」。 */
  function unitName(unit) {
    if (!isSokphah()) return unit;
    const { key, label } = Sokphah.describeUnit(unit, system());
    return label && label !== key ? `${key} ${label}` : key;
  }

  /** 速拍以早規齒做伙算。舊設定內底有開的齒，兩个功能攏算有開。 */
  function splitSavedKeys(current, keys) {
    return allComboKeys(current).filter((unit) => keys.includes(unit[0]));
  }

  /** 舊進度換做照功能算：有兩个功能的齒分袂出是佗一个，紀錄對頭開始。 */
  function splitSavedProgress(current, saved) {
    const freq = new Map();
    for (const word of current.words) {
      for (const key of word.code) {
        if (KEY_RE.test(key)) freq.set(key, (freq.get(key) || 0) + 1);
      }
    }
    const oldOrder = [...freq].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const opened = new Set(oldOrder.slice(0, saved.unlocked).map(([key]) => key));
    const firstLocked = current.order.findIndex(({ key }) => !opened.has(key[0]));
    saved.unlocked = firstLocked < 0 ? current.order.length : firstLocked;
    for (const key of Object.keys(saved.keys || {})) {
      if (Sokphah.describeUnit(key, system()).split) delete saved.keys[key];
    }
    saved.split = true;
  }

  /** 自訂模式的解鎖佮專注，照羅馬字佮輸入法分開記。頭一擺預設全部打開、無設專注。 */
  function customConfig(current = combo()) {
    const allowed = new Set(allComboKeys(current));
    const saved = state.settings.custom && state.settings.custom[comboId()];
    const opened =
      isSokphah() && Array.isArray(saved?.unlocked) && !saved.split
        ? splitSavedKeys(current, saved.unlocked)
        : saved?.unlocked;
    const unlocked = new Set(
      Array.isArray(opened) ? opened.filter((key) => allowed.has(key)) : [...allowed],
    );
    const savedFocus = Array.isArray(saved?.focus)
      ? saved.focus.filter((key) => unlocked.has(key))
      : [];
    const focus = new Set(savedFocus.length > 0 ? [savedFocus[0]] : []);
    return { unlocked, focus };
  }

  function writeCustomConfig(unlocked, focus) {
    if (!state.settings.custom || typeof state.settings.custom !== "object") {
      state.settings.custom = {};
    }
    state.settings.custom[comboId()] = {
      unlocked: [...unlocked],
      focus: [...focus].filter((key) => unlocked.has(key)),
      ...(isSokphah() && { split: true }),
    };
    saveSettings();
  }

  /** 這馬實際打開的練習鍵。自訂讀家己揀的；練習全部打開全部；逐條解鎖讀進度。 */
  function unlockedKeySet(current, saved) {
    if (practiceMode() === "all") return new Set(allComboKeys(current));
    if (practiceMode() === "custom") return customConfig(current).unlocked;
    return new Set(current.order.slice(0, saved.unlocked).map(({ key }) => key));
  }

  function unlockedCount(current, saved) {
    return unlockedKeySet(current, saved).size;
  }

  function showHint() {
    return els.hintSelect.value === "code";
  }

  function target() {
    return Number(els.targetRange.value) || DEFAULT_TARGET;
  }

  function combo() {
    return comboOf(system(), method());
  }

  function progressId() {
    return `${system()}-${method()}-${inputMode()}`;
  }

  function progress() {
    const current = combo();
    const id = progressId();
    let saved = state.progress[id];
    if (!saved || typeof saved !== "object") {
      saved = { unlocked: current.startKeys, keys: {}, ...(isSokphah() && { split: true }) };
      state.progress[id] = saved;
    }
    if (isSokphah() && !saved.split) splitSavedProgress(current, saved);
    if (!saved.keys || typeof saved.keys !== "object") saved.keys = {};
    const unlocked = Number(saved.unlocked) || 0;
    saved.unlocked = Math.min(current.order.length, Math.max(current.startKeys, unlocked));
    return saved;
  }

  /** 舊進度只照羅馬字佮輸入法分開。拆開拍漢字、拍羅馬字的時陣，兩組攏沿用原本的紀錄。 */
  function migrateProgress() {
    const legacy = /^(tailo|poj)-(numeric|telex)$/;
    let changed = false;
    for (const id of Object.keys(state.progress)) {
      if (!legacy.test(id)) continue;
      const saved = state.progress[id];
      if (saved && typeof saved === "object") {
        for (const mode of ["roman", "hanji"]) {
          const nextId = `${id}-${mode}`;
          if (!state.progress[nextId]) {
            state.progress[nextId] = JSON.parse(JSON.stringify(saved));
            changed = true;
          }
        }
      }
      delete state.progress[id];
      changed = true;
    }
    if (changed) saveProgress();
  }

  function saveSettings() {
    const custom = state.settings.custom;
    state.settings = {
      system: system(),
      method: method(),
      inputMode: inputMode(),
      mode: practiceMode(),
      hint: showHint() ? "code" : "none",
      target: target(),
    };
    if (custom && typeof custom === "object") state.settings.custom = custom;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  }

  function saveProgress() {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(state.progress));
  }

  function escapeHtml(text) {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function keySpeed(stat) {
    return stat && stat.n > 0 ? 60000 / stat.ms : 0;
  }

  function confidence(stat) {
    if (!stat || stat.n === 0) return 0;
    const ratio = Math.min(1, keySpeed(stat) / target());
    return stat.n < MIN_SAMPLES ? Math.min(ratio, 0.99) : ratio;
  }

  function reachedTarget(stat) {
    return Boolean(stat) && stat.n >= MIN_SAMPLES && keySpeed(stat) >= target();
  }

  /** 輸入碼模式慣勢省聲調的人，調號的齒拍無夠濟擺，袂使擋牢解鎖抑是一直出來練。 */
  function toneExempt(saved, key) {
    if (inputMode() !== "code" || !saved.tonesSkipped || !isToneKey(key)) return false;
    return !saved.keys[key] || saved.keys[key].n < MIN_SAMPLES;
  }

  function recordHit(key, ms) {
    const keys = progress().keys;
    const stat = keys[key] || (keys[key] = { ms, n: 0, miss: 0 });
    stat.ms = stat.n === 0 ? ms : stat.ms + (ms - stat.ms) * SPEED_SMOOTHING;
    stat.n += 1;
  }

  function recordMiss(key) {
    const keys = progress().keys;
    const stat = keys[key] || (keys[key] = { ms: 0, n: 0, miss: 0 });
    stat.miss += 1;
  }

  function wordUnlocked(word, unlocked) {
    return word.keys.every((key) => unlocked.has(key));
  }

  function lessonPool(current, unlocked) {
    return current.words.filter((word) => wordUnlocked(word, unlocked));
  }

  function rarePool(current, unlocked) {
    return (current.rareWords || []).filter((word) => wordUnlocked(word, unlocked));
  }

  function practicableKeys(pool) {
    const keys = new Set();
    for (const word of pool) word.keys.forEach((key) => keys.add(key));
    return keys;
  }

  /** 所有練會著的鍵攏到目標速度，就開下一个鍵。練習全部佮自訂無閣自動解鎖。 */
  function unlockReadyKeys() {
    if (practiceMode() !== "unlock") return [];
    const current = combo();
    const saved = progress();
    const opened = [];
    while (saved.unlocked < current.order.length) {
      const unlocked = unlockedKeySet(current, saved);
      const practicable = practicableKeys(lessonPool(current, unlocked));
      const ready = current.order
        .slice(0, saved.unlocked)
        .every(
          ({ key }) =>
            !practicable.has(key) || toneExempt(saved, key) || reachedTarget(saved.keys[key]),
        );
      if (!ready) break;
      opened.push(current.order[saved.unlocked].key);
      saved.unlocked += 1;
    }
    return opened;
  }

  function rankedPracticeKeys(current, saved, practicable) {
    // 分數仝款時留佇頻率順序較頭前的項目，例如滑台語先練 k。
    const unlocked = unlockedKeySet(current, saved);
    const keys = current.order
      .map(({ key }) => key)
      .filter((key) => unlocked.has(key) && practicable.has(key));
    if (isCustom()) {
      const focus = customConfig(current).focus;
      // 無設專注就是純隨機，毋免照速度排。
      if (focus.size === 0) return [];
      const focused = keys.filter((key) => focus.has(key));
      // 專注的鍵若這馬組袂出詞，就退回佇已解鎖的鍵裡隨機。
      if (focused.length === 0) return [];
      return focused.sort((a, b) => confidence(saved.keys[a]) - confidence(saved.keys[b]));
    }
    return keys.filter((key) => !toneExempt(saved, key)).sort((a, b) => confidence(saved.keys[a]) - confidence(saved.keys[b]));
  }

  // 歌詞詞頻差很多。用 log(1+freq) 才會優先高頻，又無予「的、你、我」佔滿每一列。
  const UNSEEN_WORD_WEIGHT = 0.15;

  function wordWeight(freq) {
    const count = Number(freq) || 0;
    return count > 0 ? Math.log1p(count) : UNSEEN_WORD_WEIGHT;
  }

  function weightedShuffle(list) {
    return list
      .map((word) => ({ word, score: Math.random() ** (1 / word.weight) }))
      .sort((a, b) => b.score - a.score)
      .map((item) => item.word);
  }

  /** 有詞頻的詞優先。這个鍵若無高頻詞，才退回辭典裡無出現佇歌詞的詞目。 */
  function preferFrequent(list) {
    const known = list.filter((word) => word.freq > 0);
    return known.length > 0 ? known : list;
  }

  function lessonFilled(picked, syllables) {
    return (
      picked.length >= LESSON_MAX_WORDS ||
      (syllables >= LESSON_SYLLABLES && picked.length >= LESSON_MIN_WORDS)
    );
  }

  function keyHits(word, key) {
    const units = word.units || [...word.code].filter((ch) => KEY_RE.test(ch));
    return units.filter((unit) => unit === key).length;
  }

  function lessonHits(picked, key) {
    return picked.reduce((sum, word) => sum + keyHits(word, key), 0);
  }

  /** 某一个項目可用的詞若未滿五個，就加入較低頻的單音節詞。 */
  function keyWordList(pool, extras, key) {
    const coreList = pool.filter((word) => word.keys.includes(key));
    const list = preferFrequent(coreList);
    if (list.length >= MIN_SAMPLES) return list;
    const rare = extras.filter((word) => word.keys.includes(key));
    if (rare.length === 0) return list;
    const merged = list.concat(rare);
    const preferred = preferFrequent(merged);
    return preferred.length >= MIN_SAMPLES ? preferred : merged;
  }

  function pickLessonWords(pool, keys, extras = []) {
    const picked = [];
    let syllables = 0;
    const add = (word) => {
      picked.push(word);
      syllables += word.syllables;
    };
    const take = (list) => {
      for (const word of weightedShuffle(list)) {
        if (lessonFilled(picked, syllables)) return;
        if (picked.includes(word)) continue;
        add(word);
      }
    };
    // 少用的項目若無夠五擺，允許同一輪重複出題，補到解鎖需要的次數。
    const fillKey = (key) => {
      const list = keyWordList(pool, extras, key);
      if (list.length === 0) return;
      take(list);
      while (lessonHits(picked, key) < MIN_SAMPLES && picked.length < LESSON_MAX_WORDS) {
        const unused = list.filter((word) => !picked.includes(word));
        const word = weightedShuffle(unused.length > 0 ? unused : list)[0];
        add(word);
      }
    };
    // 先練上慢的項目；不足才照慢的順序補，所以會優先用第二慢的項目。
    for (const key of keys) {
      if (picked.length > 0 && lessonFilled(picked, syllables)) break;
      fillKey(key);
    }
    if (!lessonFilled(picked, syllables)) take(preferFrequent(pool));
    return picked;
  }

  // 照實際的鍵盤排，拍字的時對位較緊；滑台語的聲韻毋是單齒，照解鎖順序排就好。
  function keyboardSlots(current) {
    const keyboard = !isSlide();
    els.keyTiles.classList.toggle("is-keyboard", keyboard);
    els.keyTiles.classList.toggle("has-sounds", isSokphah());
    els.keyTiles.classList.toggle("is-custom", isCustom());
    if (!keyboard) return null;
    const slots = new Map();
    const used = new Set(current.order.map(({ key }) => key[0]));
    for (const [keys, shift] of KEYBOARD_ROWS) {
      if (![...keys].some((key) => used.has(key))) continue;
      const row = document.createElement("div");
      row.className = /[0-9]/.test(keys) ? "key-row is-digits" : "key-row";
      row.setAttribute("role", "presentation");
      row.style.setProperty("--shift", shift);
      for (const key of keys) {
        const slot = document.createElement("span");
        slot.className = "key-slot";
        slot.setAttribute("aria-hidden", "true");
        slots.set(key, slot);
        row.appendChild(slot);
      }
      els.keyTiles.appendChild(row);
    }
    return slots;
  }

  /** 有兩个功能的齒：看起來是一齒，內底有兩爿，逐爿家己一个單位。 */
  function splitKey(slots, key) {
    const slot = slots.get(key);
    if (slot.classList.contains("key-split")) return slot;
    const group = document.createElement("span");
    group.className = "key-split is-locked";
    group.setAttribute("role", "presentation");
    const cap = document.createElement("span");
    cap.className = "key-cap";
    cap.setAttribute("aria-hidden", "true");
    const sound = document.createElement("span");
    sound.className = "key-sound";
    const slash = document.createElement("span");
    slash.className = "key-slash";
    slash.textContent = "/";
    sound.appendChild(slash);
    cap.append(key, sound);
    group.appendChild(cap);
    slot.replaceWith(group);
    slots.set(key, group);
    return group;
  }

  function placeHalf(tile, group, role) {
    const has = (name) => tile.classList.contains(name);
    const second = role.index === 1;
    const label = document.createElement("span");
    label.className = "key-role";
    label.classList.toggle("is-locked", has("is-locked"));
    label.classList.toggle("is-marked", has("is-focus") || has("is-chosen"));
    label.textContent = role.label;
    const slash = group.querySelector(".key-slash");
    if (second) slash.after(label);
    else slash.before(label);

    tile.classList.add("key-half");
    tile.classList.toggle("is-second", second);
    if (second) group.appendChild(tile);
    else group.firstChild.after(tile);

    if (!has("is-locked")) group.classList.remove("is-locked");
    for (const name of ["is-focus", "is-chosen"]) if (has(name)) group.classList.add(name);
    if (has("has-speed")) {
      const mix = parseFloat(tile.dataset.mix);
      const other = parseFloat(group.style.getPropertyValue("--key-mix"));
      group.classList.add("has-speed");
      group.style.setProperty("--key-mix", `${Number.isNaN(other) ? mix : Math.min(mix, other)}%`);
    }
  }

  function placeTile(tile, slots, role) {
    if (!slots) els.keyTiles.appendChild(tile);
    else if (role && role.split) placeHalf(tile, splitKey(slots, role.key), role);
    else slots.get(tile.dataset.key).replaceWith(tile);
  }

  function syncCustomPanel() {
    const custom = isCustom();
    els.customKeys.hidden = !custom;
    if (!custom) return;
    const unlocking = state.customEdit !== "focus";
    els.customUnlockBtn.setAttribute("aria-pressed", String(unlocking));
    els.customFocusBtn.setAttribute("aria-pressed", String(!unlocking));
    const focusCount = customConfig().focus.size;
    els.customClearFocusBtn.hidden = focusCount === 0;
  }

  function renderKeys() {
    const current = combo();
    const saved = progress();
    const unlocked = unlockedKeySet(current, saved);
    const chosen = isCustom() ? customConfig(current).focus : new Set();
    const practicable = practicableKeys(lessonPool(current, unlocked));
    const custom = isCustom();
    els.keyTiles.replaceChildren();
    const slots = keyboardSlots(current);
    current.order.forEach(({ key }) => {
      const tile = document.createElement("span");
      const stat = saved.keys[key];
      const locked = !unlocked.has(key);
      const idle = !locked && !practicable.has(key);
      const measured = !locked && stat && stat.n > 0;
      tile.className = "key-tile";
      const role = isSokphah() ? Sokphah.describeUnit(key, system()) : null;
      tile.textContent = role && role.split ? "" : role ? role.key : key;
      tile.dataset.key = key;
      if (role && role.sound) {
        tile.dataset.sound = role.sound;
        if (!role.split && role.label !== role.key) {
          const caption = document.createElement("span");
          caption.className = "key-sound";
          caption.textContent = role.label;
          tile.appendChild(caption);
        }
      }
      tile.setAttribute("role", custom ? "button" : "listitem");
      if (custom) {
        tile.classList.add("is-editable");
        tile.tabIndex = 0;
        tile.setAttribute(
          "aria-pressed",
          String(state.customEdit === "focus" ? chosen.has(key) : !locked),
        );
      }
      if (locked) {
        tile.classList.add("is-locked");
        tile.dataset.status = custom ? "猶未開，揤一下共開開" : "猶未開";
      } else if (idle) {
        tile.classList.add("is-idle");
        tile.dataset.status = custom
          ? "這馬設定的齒鬥袂出任何的詞"
          : "等後壁的齒攏開了才有詞通練";
      }
      if (chosen.has(key)) {
        tile.classList.add("is-chosen");
        tile.dataset.status = tile.dataset.status
          ? `${tile.dataset.status}，專注練習`
          : "專注練習";
      }
      if (measured) {
        const mix = `${Math.round(confidence(stat) * 100)}%`;
        tile.dataset.speed = String(Math.round(keySpeed(stat)));
        tile.dataset.mix = mix;
        tile.dataset.meta = `拍 ${stat.n} 擺`;
        if (!idle) {
          tile.classList.add("has-speed");
          tile.style.setProperty("--key-mix", mix);
        }
      } else if (!tile.dataset.status) {
        tile.dataset.status = "猶未有紀錄";
      }
      const label = role && role.sound ? [role.key, role.sound] : [key];
      if (tile.dataset.speed) label.push(`${tile.dataset.speed} 齒/分`, tile.dataset.meta);
      if (tile.dataset.status) label.push(tile.dataset.status);
      tile.setAttribute("aria-label", label.join("，"));
      if (key === state.focus) tile.classList.add("is-focus");
      placeTile(tile, slots, role);
    });
    // 觸控點過的齒會一直算 :hover，所以干焦滑鼠才照 hover 重畫
    const hovered = pointerKind === "mouse" && els.keyTiles.querySelector(".key-tile:hover");
    if (hovered) showKeyTip(hovered);
    else hideKeyTip();
  }

  let pointerKind = "mouse";
  let tipKey = null;

  function showKeyTip(tile) {
    tipKey = tile.dataset.key;
    const tip = els.keyTip;
    tip.replaceChildren();
    const name = document.createElement("div");
    name.className = "key-tooltip-key";
    name.textContent = tile.dataset.sound
      ? `${tile.dataset.key[0]}　${tile.dataset.sound}`
      : tile.dataset.key;
    tip.appendChild(name);

    const speed = document.createElement("div");
    speed.className = "key-tooltip-speed";
    if (tile.dataset.speed) {
      speed.classList.add("is-measured");
      speed.style.setProperty("--tip-mix", tile.dataset.mix || "0%");
      speed.append(tile.dataset.speed);
      const unit = document.createElement("span");
      unit.className = "key-tooltip-unit";
      unit.textContent = " 齒/分";
      speed.append(unit);
    } else {
      speed.classList.add("is-empty");
      speed.textContent = tile.dataset.status || "猶未有紀錄";
    }
    tip.appendChild(speed);

    if (tile.dataset.meta) {
      const meta = document.createElement("div");
      meta.className = "key-tooltip-meta";
      meta.textContent = tile.dataset.meta;
      tip.appendChild(meta);
    }
    if (tile.dataset.speed && tile.dataset.status) {
      const note = document.createElement("div");
      note.className = "key-tooltip-meta";
      note.textContent = tile.dataset.status;
      tip.appendChild(note);
    }

    tip.hidden = false;
    placeKeyTip(tile);
  }

  function hideKeyTip() {
    tipKey = null;
    els.keyTip.hidden = true;
  }

  function placeKeyTip(tile) {
    const tip = els.keyTip;
    const rect = tile.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const gap = 8;
    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    let top = rect.bottom + gap;
    left = Math.max(gap, Math.min(left, window.innerWidth - tipRect.width - gap));
    // 手機鍵盤展開的時，看會著的範圍比 innerHeight 較細
    const view = window.visualViewport;
    const viewTop = view ? view.offsetTop : 0;
    const viewBottom = view ? view.offsetTop + view.height : window.innerHeight;
    if (top + tipRect.height > viewBottom - gap) top = rect.top - tipRect.height - gap;
    if (top < viewTop + gap) top = viewTop + gap;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  // 逐項家己一个 span，項目之間用 CSS 的間距隔開（空白是留予讀屏軟體的）
  function spacedItemsHtml(items) {
    return items.map((item) => `<span>${escapeHtml(item)}</span>`).join(" ");
  }

  function updateSummary() {
    const current = combo();
    const saved = progress();
    const names = practiceNames();
    const unlocked = unlockedCount(current, saved);
    const unit = isSlide() ? "个聲韻" : isSokphah() ? "項" : "齒";
    const focus = state.focus
      ? ` <span class="focus-item">練習拍 <kbd>${escapeHtml(unitName(state.focus))}</kbd></span>`
      : "";
    els.summary.innerHTML =
      spacedItemsHtml([
        names.method,
        inputMode() === "roman" ? `拍${names.system}` : names.input,
        `目標 ${target()} 齒/分`,
      ]) + focus;
    if (isCustom()) {
      const chosen = [...customConfig(current).focus];
      const focusNote = chosen.length > 0 ? `專注 ${chosen.map(unitName).join("、")}` : "純隨機";
      els.note.textContent = `自訂拍開 ${unlocked} / ${current.order.length} ${unit}，${focusNote}`;
    } else {
      els.note.textContent = `已經解鎖 ${unlocked} / ${current.order.length} ${unit}`;
    }
    syncCustomPanel();
  }

  function hintHtml(word) {
    if (!showHint()) return "";
    return `<span class="tone-assist">${escapeHtml(word.code)}</span>`;
  }

  function normalizeHanji(text) {
    return (text || "").normalize("NFC").replace(/\s+/g, "");
  }

  /** 速拍的齒佮羅馬字攏是英文字母，看袂出是佗一種，所以逐詞對照題目。 */
  function sokphahTyped(raw, finalize) {
    const chunks = raw.split(/\s+/);
    return chunks
      .map((chunk, index) =>
        Sokphah.matchTyped(
          chunk,
          state.lesson.syllables[index] || [],
          finalize || index < chunks.length - 1,
        ),
      )
      .join(" ");
  }

  /** 輸入碼模式：連字符佮空白有拍無拍攏會使，所以攏提掉才對照。 */
  function plainCode(code) {
    return code.replace(/[\s-]+/g, "");
  }

  function isToneKey(key) {
    return (method() === "telex" ? /^[xvydwq]$/ : /^[0-9]$/).test(key);
  }

  /** 題目拆做音節：{ bodies: 無調號的拍法, tone: 調號 } */
  function codeSyllables(word) {
    return word.roman
      .split(/[\s-]+/)
      .filter(Boolean)
      .map((syllable) => {
        if (isSokphah()) {
          const { body, alias, tone } = Sokphah.encodeSyllable(syllable);
          return { bodies: alias ? [body, alias] : [body], tone };
        }
        const full = syllableCode(syllable, toneMethod(), true);
        const body = syllableBase(syllable);
        return { bodies: [body], tone: full.slice(body.length) };
      });
  }

  /**
   * 對照題目，共拍落去的碼補做完整的輸入碼。聲調會使省，拍毋著就算毋著。
   * closed 表示上尾的音節拍煞矣（後壁有空白）；若無，可能猶欲拍聲調，先莫補。
   * skipped 是省去的聲調佇完整輸入碼內底的位置，彼寡齒無拍著，袂使算速度。
   */
  function matchCode(typed, syllables, closed, index = 0, out = "", skipped = []) {
    if (!typed) return { out, skipped, ok: true };
    if (index >= syllables.length) return { out: out + typed, skipped, ok: false };
    const { bodies, tone } = syllables[index];
    const filled = out + bodies[0];
    const withTone = filled + tone;
    const withoutTone = tone ? [...skipped, filled.length] : skipped;
    let best = null;
    const keep = (result) => {
      const better =
        !best ||
        (result.ok && !best.ok) ||
        (result.ok === best.ok && result.out.length > best.out.length);
      if (better) best = result;
    };
    for (const body of bodies) {
      if (!typed.startsWith(body)) {
        if (body.startsWith(typed)) {
          keep({ out: out + bodies[0].slice(0, typed.length), skipped, ok: true });
        }
        continue;
      }
      const rest = typed.slice(body.length);
      if (!rest) {
        keep(
          closed
            ? { out: withTone, skipped: withoutTone, ok: true }
            : { out: out + bodies[0].slice(0, body.length), skipped, ok: true },
        );
      } else if (tone && rest.startsWith(tone)) {
        keep(matchCode(rest.slice(tone.length), syllables, closed, index + 1, withTone, skipped));
      } else if (isToneKey(rest[0])) {
        keep({ out: filled + rest, skipped, ok: false });
      } else {
        keep(matchCode(rest, syllables, closed, index + 1, withTone, withoutTone));
      }
    }
    return best || { out: out + typed, skipped, ok: false };
  }

  function codeTyped(raw, finalize) {
    const lesson = state.lesson;
    const closed = finalize || /\s$/.test(raw);
    lesson.skipped = new Set();
    // 輸入法若直接出有調符的羅馬字，嘛算著
    if (/[^\x00-\x7f]/.test(raw)) {
      if (isSokphah()) {
        return Sokphah.matchTyped(raw.replace(/\s+/g, "-"), lesson.syllables.flat(), closed);
      }
      return plainCode(romanToCode(raw.toLowerCase(), toneMethod(), closed));
    }
    const result = matchCode(plainCode(raw.toLowerCase()), lesson.codeSyllables, closed);
    lesson.skipped = new Set(result.skipped);
    return result.out;
  }

  function typedOf(raw, finalize = false) {
    if (state.lesson.mode === "code") return codeTyped(raw || "", finalize);
    if (state.lesson.mode === "hanji") return normalizeHanji(raw);
    if (isSokphah()) return sokphahTyped(raw || "", finalize);
    return romanToCode((raw || "").toLowerCase(), toneMethod(), finalize);
  }

  function resetTrack() {
    state.track = { prefix: 0, missAt: -1, misses: 0, words: 0, lastAt: null };
  }

  function fitInput() {
    const input = els.input;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
  }

  /** 題目輸入碼的逐个位置是佗一个練習單位；空白無單位。 */
  function unitPositions(code, words) {
    const units = words.flatMap((word) => word.units);
    let next = 0;
    return [...code].map((ch) => (KEY_RE.test(ch) ? units[next++] : null));
  }

  function renderLesson(words, options = {}) {
    const mode = inputMode();
    const fragments = [];
    const expected = [];
    const wordOfMark = [];
    words.forEach((word, index) => {
      const hint = hintHtml(word);
      if (mode === "hanji") {
        fragments.push(
          `<ruby class="char-mark">${escapeHtml(word.hanji)}<rt class="${hint ? "has-tone-assist" : ""}">${hint}${escapeHtml(word.roman)}</rt></ruby>`,
        );
        expected.push(normalizeHanji(word.hanji));
        wordOfMark.push(word);
        return;
      }
      fragments.push(`<span class="char-mark">${escapeHtml(word.roman)}${hint}</span>`);
      expected.push(mode === "code" ? plainCode(word.code) : word.code);
      wordOfMark.push(word);
      if (index === words.length - 1) return;
      if (mode === "code") {
        // 輸入碼的空白有拍無拍攏會使，干焦顯示，無算題目
        fragments.push(`<span class="word-gap"> </span>`);
      } else {
        fragments.push(`<span class="word-gap char-mark"> </span>`);
        expected.push(" ");
        wordOfMark.push(null);
      }
    });
    els.line.innerHTML = fragments.join("");
    els.line.classList.toggle("is-hanji", mode === "hanji");
    state.lesson = {
      words,
      mode,
      expected,
      wordOfMark,
      marks: [...els.line.querySelectorAll(".char-mark")],
      target: expected.join(""),
      syllables: isSokphah()
        ? words.flatMap((word) => word.roman.split(/\s+/)).map(Sokphah.wordSyllables)
        : null,
      codeSyllables: mode === "code" ? words.flatMap(codeSyllables) : null,
      skipped: new Set(),
      unitAt: isSokphah() ? unitPositions(expected.join(""), words) : null,
      spans:
        mode !== "hanji" && isSlide()
          ? unitSpans(
              expected.join(""),
              words.flatMap((word) => word.units || []),
            )
          : null,
    };
    if (!options.keepTimer) {
      state.locked = "";
      state.lastValue = "";
      els.input.value = "";
      els.input.readOnly = false;
      els.confirmHint.hidden = true;
      els.nextHint.hidden = true;
      els.nextBtn.hidden = true;
      state.finished = false;
      state.startedAt = null;
      resetTrack();
      fitInput();
    }
    if (!options.keepBanner) {
      els.banner.hidden = true;
      els.banner.textContent = "";
    }
    evaluate(typedOf(els.input.value));
    if (!options.keepTimer) els.input.focus();
  }

  function beginLesson(options = {}) {
    const current = combo();
    const saved = progress();
    const unlocked = unlockedKeySet(current, saved);
    const pool = lessonPool(current, unlocked);
    const keys = rankedPracticeKeys(current, saved, practicableKeys(pool));
    // 這輪的詞是照這个齒選的，所以規輪攏固定，後一輪才換
    state.focus = keys[0] || null;
    renderKeys();
    updateSummary();
    const words = pickLessonWords(pool, keys, rarePool(current, unlocked));
    if (words.length > 0) {
      renderLesson(words, options);
      return;
    }
    state.lesson = null;
    state.finished = true;
    els.line.replaceChildren();
    els.input.value = "";
    els.input.readOnly = true;
    els.nextHint.hidden = true;
    els.nextBtn.hidden = true;
    els.banner.hidden = false;
    els.banner.textContent = isCustom()
      ? "這馬開開的齒仔鬥袂出題目，請閣拍開閣較濟齒。"
      : "這馬無題目通練。";
    fitInput();
  }

  function evaluate(typed) {
    const lesson = state.lesson;
    let cursor = 0;
    let correctSyllables = 0;
    let correctKeys = 0;
    let leadingWords = 0;
    let broken = false;
    lesson.marks.forEach((element, index) => {
      element.classList.remove("correct", "incorrect", "current");
      const expected = lesson.expected[index];
      const word = lesson.wordOfMark[index];
      const slice = typed.slice(cursor, cursor + expected.length);
      cursor += expected.length;
      if (slice.length === 0) {
        broken = true;
        return;
      }
      if (slice === expected) {
        element.classList.add("correct");
        if (!word) return;
        correctSyllables += word.syllables;
        correctKeys += wordStrokeCount(word);
        if (!broken) leadingWords += 1;
        return;
      }
      broken = true;
      if (expected.startsWith(slice)) {
        element.classList.add("current");
      } else {
        element.classList.add("incorrect");
      }
    });
    return { leadingWords, correctKeys, correctSyllables };
  }

  /** 羅馬字佮輸入碼模式：對照輸入碼，逐鍵記錄速度佮拍毋著的鍵。 */
  function trackRoman(typed) {
    const track = state.track;
    const goal = state.lesson.target;
    const unitAt = state.lesson.unitAt;
    const now = performance.now();
    let prefix = 0;
    while (prefix < typed.length && prefix < goal.length && typed[prefix] === goal[prefix]) {
      prefix += 1;
    }
    let changed = false;
    if (prefix > track.prefix) {
      if (track.lastAt !== null) {
        const skipped = state.lesson.skipped;
        let pressed = 0;
        for (let index = track.prefix; index < prefix; index += 1) {
          if (!skipped.has(index)) pressed += 1;
        }
        const perKey = (now - track.lastAt) / Math.max(1, pressed);
        if (perKey <= MAX_KEY_INTERVAL_MS) {
          for (let index = track.prefix; index < prefix; index += 1) {
            if (skipped.has(index) || !KEY_RE.test(goal[index])) continue;
            recordHit(unitAt ? unitAt[index] : goal[index], perKey);
            changed = true;
          }
        }
      }
      track.lastAt = now;
    } else if (prefix < track.prefix) {
      track.lastAt = now;
    }
    track.prefix = prefix;
    if (typed.length > prefix) {
      if (track.missAt !== prefix && KEY_RE.test(goal[prefix] || "")) {
        recordMiss(unitAt ? unitAt[prefix] : goal[prefix]);
        track.misses += 1;
        changed = true;
      }
      track.missAt = prefix;
    } else {
      track.missAt = -1;
    }
    return changed;
  }

  /** 滑台語羅馬字：聲母、韻母當作一齒，聲調數字毋算練習單位。 */
  function trackSlide(typed) {
    const track = state.track;
    const goal = state.lesson.target;
    const spans = state.lesson.spans || [];
    const now = performance.now();
    let prefix = 0;
    while (prefix < typed.length && prefix < goal.length && typed[prefix] === goal[prefix]) {
      prefix += 1;
    }
    let changed = false;
    if (prefix > track.prefix) {
      const fresh = spans.filter((span) => span.end > track.prefix && span.end <= prefix);
      if (track.lastAt !== null && fresh.length > 0) {
        const perKey = (now - track.lastAt) / fresh.length;
        if (perKey <= MAX_KEY_INTERVAL_MS) {
          fresh.forEach((span) => recordHit(span.key, perKey));
          changed = true;
        }
      }
      track.lastAt = now;
    } else if (prefix < track.prefix) {
      track.lastAt = now;
    }
    track.prefix = prefix;
    if (typed.length > prefix) {
      const span =
        spans.find((item) => prefix >= item.start && prefix < item.end) ||
        [...spans].reverse().find((item) => item.end <= prefix) ||
        spans.find((item) => item.start > prefix);
      if (track.missAt !== prefix && span) {
        recordMiss(span.key);
        track.misses += 1;
        changed = true;
      }
      track.missAt = prefix;
    } else {
      track.missAt = -1;
    }
    return changed;
  }

  /** 漢字模式看袂著逐鍵，用拍好一个詞的時間平均分予伊的輸入單位。 */
  function trackHanji(leadingWords) {
    const track = state.track;
    const now = performance.now();
    let changed = false;
    if (leadingWords > track.words) {
      if (track.lastAt !== null) {
        const keys = state.lesson.words.slice(track.words, leadingWords).flatMap((word) =>
          word.units ? word.units : [...word.code].filter((ch) => KEY_RE.test(ch)),
        );
        const perKey = (now - track.lastAt) / keys.length;
        if (perKey <= MAX_KEY_INTERVAL_MS) {
          keys.forEach((key) => recordHit(key, perKey));
          changed = keys.length > 0;
        }
      }
      track.lastAt = now;
    } else if (leadingWords < track.words) {
      track.lastAt = now;
    }
    track.words = leadingWords;
    return changed;
  }

  function formatElapsed(seconds) {
    const total = Math.round(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function finishLesson() {
    const lesson = state.lesson;
    const elapsed = state.startedAt ? (Date.now() - state.startedAt) / 1000 : 0;
    const { correctKeys, correctSyllables } = evaluate(lesson.target);
    // 省去的聲調無拍著，莫算入去齒數；滑台語本底就無算聲調
    const skippedKeys = isSlide() ? 0 : lesson.skipped.size;
    if (lesson.mode === "code") progress().tonesSkipped = lesson.skipped.size > 0;
    const perMinute = (count) => (elapsed > 0 ? (count / elapsed) * 60 : 0);
    const opened = unlockReadyKeys();
    saveProgress();
    renderKeys();
    updateSummary();

    const parts = [
      `${Math.round(perMinute(correctKeys - skippedKeys))} 齒/分`,
      `${perMinute(correctSyllables).toFixed(1)} 音節/分`,
      `${formatElapsed(elapsed)} 拍完`,
    ];
    if (opened.length > 0) parts.push(`過關，解鎖「${opened.map(unitName).join("」「")}」`);
    els.banner.hidden = false;
    els.banner.innerHTML = spacedItemsHtml(parts);

    state.finished = true;
    els.input.readOnly = true;
    els.nextHint.hidden = false;
    els.nextBtn.hidden = false;
    if (window.matchMedia("(max-width: 768px)").matches) els.input.blur();
  }

  /** 聲調猶未拍，毋過已經符合的詞，嘛先標綠色。 */
  function markTyped(raw, typed) {
    const lesson = state.lesson;
    const skipped = lesson.skipped;
    const closedTyped = typedOf(raw, true);
    lesson.skipped = skipped;
    const closed = evaluate(closedTyped);
    const open = evaluate(typed);
    return closed.leadingWords > open.leadingWords ? evaluate(closedTyped) : open;
  }

  /** 頭前連紲拍著的詞鎖起來，後壁綴的空白嘛鎖。上尾拍著的詞愛等後一个詞開始拍才鎖。 */
  function lockWords(raw, leadingWords) {
    const lesson = state.lesson;
    if (leadingWords === 0) return;
    let words = 0;
    const last = lesson.wordOfMark.findIndex((word) => word && ++words === leadingWords);
    const done = lesson.expected.slice(0, last + 1).join("");
    const skipped = lesson.skipped;
    let end = raw.length;
    while (end > state.locked.length && typedOf(raw.slice(0, end), true) !== done) end -= 1;
    lesson.skipped = skipped;
    end = Math.max(end, state.locked.length);
    while (/\s/.test(raw[end] || "")) end += 1;
    if (end === raw.length) {
      lockWords(raw, leadingWords - 1);
      return;
    }
    state.locked = raw.slice(0, end);
  }

  /** 有的刪除動作擋袂牢（手機齒盤、規詞刪除、復原），改著鎖起來的詞就補轉去。 */
  function restoreLocked() {
    const input = els.input;
    const value = input.value;
    const limit = state.locked.length;
    if (value.startsWith(state.locked)) {
      // 徙出鎖起來的範圍了後，瀏覽器有時會共游標留佇拄拍的字頭前
      if (!state.composing && input.selectionStart < limit) {
        const added = Math.max(0, value.length - state.lastValue.length);
        const caret = Math.min(value.length, limit + added);
        input.setSelectionRange(caret, caret);
      }
      state.lastValue = value;
      return;
    }
    let tail = state.lastValue.slice(state.locked.length);
    while (tail && !value.endsWith(tail)) tail = tail.slice(1);
    input.value = state.locked + tail;
    input.setSelectionRange(state.locked.length, state.locked.length);
    state.lastValue = input.value;
  }

  /** 游標袂使走入去鎖起來的詞內底。 */
  function clampCaret() {
    const input = els.input;
    const limit = state.locked.length;
    if (state.composing || state.finished || document.activeElement !== input) return;
    if (input.selectionStart >= limit) return;
    input.setSelectionRange(limit, Math.max(limit, input.selectionEnd));
  }

  function onBeforeInput(event) {
    clampCaret();
    const input = els.input;
    const atLimit =
      input.selectionStart === input.selectionEnd && input.selectionStart <= state.locked.length;
    if (state.locked && atLimit && /^delete.*Backward$/.test(event.inputType)) {
      event.preventDefault();
    }
  }

  function onInput() {
    if (!state.lesson || state.finished) return;
    restoreLocked();
    if (pointerKind !== "mouse") hideKeyTip();
    fitInput();
    const lesson = state.lesson;
    const raw = els.input.value;
    if (!state.startedAt && raw.trim().length > 0) state.startedAt = Date.now();
    if (lesson.mode !== "hanji") {
      // 有的輸入法會佇詞後壁自動加空白；規組拍好了後，尾溜加的空白攏無算
      const trimmed = raw.trimEnd();
      const ready = typedOf(trimmed, true) === lesson.target;
      // 輸入碼的上尾音節愛等聲調；欲省聲調的人，揤空白抑是 Enter 才算拍煞
      const complete = lesson.mode === "code" ? typedOf(raw) === lesson.target : ready;
      const typed = typedOf(complete ? trimmed : raw);
      const track = isSlide() ? trackSlide : trackRoman;
      if (track(typed)) renderKeys();
      const { leadingWords } = markTyped(raw, typed);
      els.confirmHint.hidden = lesson.mode !== "code" || complete || !ready;
      if (state.composing) return;
      if (complete) {
        track(lesson.target);
        finishLesson();
        return;
      }
      lockWords(raw, leadingWords);
      return;
    }
    if (state.track.lastAt === null && raw.length > 0) state.track.lastAt = performance.now();
    if (state.composing) return;
    const typed = typedOf(raw);
    const { leadingWords } = evaluate(typed);
    if (trackHanji(leadingWords)) renderKeys();
    if (typed === lesson.target) finishLesson();
    else lockWords(raw, leadingWords);
  }

  function bindSettings() {
    const saved = state.settings;
    if (saved.system) els.systemSelect.value = saved.system;
    if (saved.method) els.methodSelect.value = saved.method;
    if (saved.inputMode) els.inputSelect.value = saved.inputMode;
    if (saved.mode) els.modeSelect.value = saved.mode;
    if (saved.hint) els.hintSelect.value = saved.hint;
    els.targetRange.value = String(Number(saved.target) || DEFAULT_TARGET);
    syncTarget();

    [els.systemSelect, els.methodSelect, els.inputSelect].forEach((select) => {
      select.addEventListener("change", () => {
        saveSettings();
        beginLesson();
      });
    });
    els.modeSelect.addEventListener("change", () => {
      saveSettings();
      syncPlaceholder();
      beginLesson();
    });
    const setCustomEdit = (edit) => {
      state.customEdit = edit;
      syncCustomPanel();
      renderKeys();
    };
    els.customUnlockBtn.addEventListener("click", () => setCustomEdit("unlock"));
    els.customFocusBtn.addEventListener("click", () => setCustomEdit("focus"));
    els.customAllBtn.addEventListener("click", () => {
      if (!isCustom()) return;
      writeCustomConfig(new Set(allComboKeys(combo())), customConfig().focus);
      beginLesson();
    });
    els.customNoneBtn.addEventListener("click", () => {
      if (!isCustom()) return;
      writeCustomConfig(new Set(), new Set());
      beginLesson();
    });
    els.customClearFocusBtn.addEventListener("click", () => {
      if (!isCustom()) return;
      writeCustomConfig(customConfig().unlocked, new Set());
      beginLesson();
    });
    els.hintSelect.addEventListener("change", () => {
      saveSettings();
      if (state.lesson) renderLesson(state.lesson.words, { keepTimer: true });
    });
    // 解鎖了收袂轉來，所以徙滑桿的時無檢查，等拍了一組才解鎖
    els.targetRange.addEventListener("input", () => {
      syncTarget();
      saveSettings();
      renderKeys();
      updateSummary();
    });
    const step = (move) => () => {
      els.targetRange[move]();
      els.targetRange.dispatchEvent(new Event("input"));
    };
    els.targetDown.addEventListener("click", step("stepDown"));
    els.targetUp.addEventListener("click", step("stepUp"));
  }

  function syncTarget() {
    const range = els.targetRange;
    const min = Number(range.min);
    const max = Number(range.max);
    const text = `${target()} 齒/分`;
    els.targetValue.textContent = text;
    range.setAttribute("aria-valuetext", text);
    range.style.setProperty("--fill", `${((target() - min) / (max - min)) * 100}%`);
    els.targetDown.disabled = target() <= min;
    els.targetUp.disabled = target() >= max;
  }

  /** 原生 select 留咧保存值，外觀佮展開的選單改用家己的樣式。 */
  function enhanceSelect(select) {
    const labelId = select.getAttribute("aria-labelledby");
    const wrap = document.createElement("div");
    wrap.className = "select-menu";
    const button = document.createElement("button");
    button.type = "button";
    button.id = `${select.id}Button`;
    button.className = "select-menu-button";
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-labelledby", `${labelId} ${button.id}`);
    const list = document.createElement("ul");
    list.className = "select-menu-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-labelledby", labelId);
    list.tabIndex = -1;
    list.hidden = true;
    let active = -1;

    const items = [...select.options].map((option, index) => {
      const item = document.createElement("li");
      item.id = `${select.id}Option${index}`;
      item.className = "select-menu-option";
      item.setAttribute("role", "option");
      item.textContent = option.text;
      item.addEventListener("mousemove", () => setActive(index));
      item.addEventListener("click", () => choose(index));
      list.appendChild(item);
      return item;
    });

    function sync() {
      button.textContent = select.options[select.selectedIndex]?.text || "";
      items.forEach((item, index) => {
        item.setAttribute("aria-selected", String(index === select.selectedIndex));
      });
    }

    function setActive(index) {
      active = index;
      items.forEach((item, i) => item.classList.toggle("is-active", i === index));
      if (index < 0) return;
      list.setAttribute("aria-activedescendant", items[index].id);
      items[index].scrollIntoView({ block: "nearest" });
    }

    function open() {
      list.hidden = false;
      wrap.classList.add("is-open");
      button.setAttribute("aria-expanded", "true");
      setActive(select.selectedIndex);
      list.focus();
    }

    function close(focusButton) {
      if (list.hidden) return;
      list.hidden = true;
      wrap.classList.remove("is-open");
      button.setAttribute("aria-expanded", "false");
      if (focusButton) button.focus();
    }

    function choose(index) {
      close(false);
      if (index !== select.selectedIndex) {
        select.selectedIndex = index;
        sync();
        select.dispatchEvent(new Event("change"));
      }
      const focused = document.activeElement;
      if (!focused || focused === document.body || wrap.contains(focused)) button.focus();
    }

    button.addEventListener("click", () => (list.hidden ? open() : close(true)));
    button.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) return;
      event.preventDefault();
      open();
    });
    list.addEventListener("keydown", (event) => {
      const last = items.length - 1;
      const moves = {
        ArrowDown: Math.min(last, active + 1),
        ArrowUp: Math.max(0, active - 1),
        Home: 0,
        End: last,
      };
      if (event.key in moves) {
        event.preventDefault();
        setActive(moves[event.key]);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (active >= 0) choose(active);
      } else if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      } else if (event.key === "Tab") {
        close(false);
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (!wrap.contains(event.target)) close(false);
    });

    select.classList.add("select-native");
    select.tabIndex = -1;
    select.after(wrap);
    wrap.append(button, list);
    sync();
  }

  els.reset.addEventListener("click", () => {
    const names = practiceNames();
    const label = `${names.system}・${names.method}・${names.input}`;
    if (!window.confirm(`敢欲共「${label}」的練習進度攏挕捒，對頭開始練？`)) return;
    delete state.progress[progressId()];
    saveProgress();
    beginLesson();
  });

  // 滑鼠：停佇頂懸就顯示。觸控：點一下顯示，閣點一下收起來。
  document.addEventListener(
    "pointerdown",
    (event) => {
      pointerKind = event.pointerType || "mouse";
      if (!event.target.closest(".key-tile")) hideKeyTip();
    },
    true,
  );
  // 點齒的時莫予輸入框失去焦點，手機鍵盤才袂收起來
  els.keyTiles.addEventListener("mousedown", (event) => event.preventDefault());
  function toggleCustomKey(key) {
    if (!isCustom() || !key) return;
    const current = combo();
    if (!allComboKeys(current).includes(key)) return;
    const { unlocked, focus } = customConfig(current);
    const previous = [...focus][0] || null;
    if (state.customEdit === "focus") {
      focus.clear();
      if (previous !== key) {
        unlocked.add(key);
        focus.add(key);
      }
    } else if (unlocked.has(key)) {
      unlocked.delete(key);
      focus.delete(key);
    } else {
      unlocked.add(key);
    }
    writeCustomConfig(unlocked, focus);
    beginLesson();
  }

  els.keyTiles.addEventListener("click", (event) => {
    const tile = event.target.closest(".key-tile");
    if (!tile) return;
    if (isCustom()) {
      toggleCustomKey(tile.dataset.key);
      return;
    }
    if (pointerKind === "mouse") return;
    if (tipKey === tile.dataset.key) hideKeyTip();
    else showKeyTip(tile);
  });
  els.keyTiles.addEventListener("keydown", (event) => {
    if (!isCustom() || (event.key !== "Enter" && event.key !== " ")) return;
    const tile = event.target.closest(".key-tile");
    if (!tile) return;
    event.preventDefault();
    toggleCustomKey(tile.dataset.key);
  });
  els.keyTiles.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse") return;
    pointerKind = "mouse";
    const tile = event.target.closest(".key-tile");
    if (tile) showKeyTip(tile);
  });
  els.keyTiles.addEventListener("pointerout", (event) => {
    if (event.pointerType !== "mouse" || !event.target.closest(".key-tile")) return;
    const related = event.relatedTarget;
    const next = related && related.closest ? related.closest(".key-tile") : null;
    if (next && els.keyTiles.contains(next)) return;
    hideKeyTip();
  });
  window.addEventListener("scroll", hideKeyTip, true);
  document.getElementById("settingsDetails").addEventListener("toggle", hideKeyTip);

  els.input.addEventListener("beforeinput", onBeforeInput);
  els.input.addEventListener("input", onInput);
  document.addEventListener("selectionchange", clampCaret);
  window.addEventListener("resize", fitInput);
  els.input.addEventListener("compositionstart", () => {
    state.composing = true;
  });
  els.input.addEventListener("compositionend", () => {
    state.composing = false;
    onInput();
  });
  els.input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || state.composing || event.isComposing) return;
    event.preventDefault();
    if (state.finished) beginLesson({ keepBanner: true });
    else if (!els.confirmHint.hidden) {
      els.input.value += " ";
      onInput();
    }
  });
  els.nextBtn.addEventListener("click", () => {
    if (!state.finished) return;
    beginLesson({ keepBanner: true });
  });
  els.input.addEventListener("paste", (event) => event.preventDefault());

  function syncPlaceholder() {
    if (window.matchMedia("(max-width: 768px)").matches) {
      els.input.placeholder = "直接拍字";
      return;
    }
    els.input.placeholder =
      practiceMode() === "all"
        ? "直接拍字，集中練習拍上慢的齒！"
        : practiceMode() === "custom"
          ? "直接拍字，照家己揀的齒練習！"
          : "直接拍字，系統會沓沓仔解鎖欲練習的齒，系統性練習，愈拍愈緊！";
  }

  migrateProgress();
  bindSettings();
  syncPlaceholder();
  window.matchMedia("(max-width: 768px)").addEventListener("change", syncPlaceholder);
  [els.systemSelect, els.methodSelect, els.inputSelect, els.modeSelect, els.hintSelect].forEach(
    enhanceSelect,
  );
  beginLesson();
})();
