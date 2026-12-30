/*
  速拍（Sok-phah）：共台羅／白話字轉做速拍的輸入碼，練習頁佮測速頁共用。
  齒位照 https://github.com/madmaxieee/taigikeyboard 的 feat/sok-phah 分支：
  engine/phonetics/src/shorthand.rs
*/
window.Sokphah = (() => {
  "use strict";

  // 零聲母愛先拍 w
  const INITIALS = {
    "": "w", p: "p", ph: "f", m: "m", b: "b", t: "t", th: "y", n: "n", l: "l",
    k: "k", kh: "d", ng: "v", g: "g", ts: "c", tsh: "x", s: "s", j: "j", h: "h",
  };
  const INITIALS_BY_LENGTH = Object.keys(INITIALS).sort((a, b) => b.length - a.length);
  const VOWELS = {
    a: "a", e: "e", i: "i", o: "o", u: "u", ia: "q", ua: "z",
    oo: "w", ue: "b", au: "g", ai: "j", iu: "f", ui: "y", io: "v",
    iau: "ig", uai: "uj", ioo: "iw",
    ir: "ir", er: "er", or: "or", ior: "vr", ere: "br",
  };
  // 長的愛先比
  const CODAS = [
    ["nnh", "lh"], ["nn", "l"], ["ng", "x"], ["p", "p"], ["t", "t"],
    ["k", "k"], ["h", "h"], ["m", "m"], ["n", "n"], ["", ""],
  ];
  // 規个韻母一齒
  const PACKED_FINALS = { ang: "s", ing: "n", ong: "c", an: "d", in: "p", un: "t", iut: "iut" };
  const SYLLABIC = { m: "m", mh: "mh", ng: "x", ngh: "xh" };
  // 仝一个韻母的另外一種拍法
  const FINAL_ALIASES = { qn: "id", qx: "is", vx: "ic", zn: "ud", zx: "us" };

  const TONE_MARKS = {
    "\u0301": 2, "\u0300": 3, "\u0302": 5, "\u030C": 6,
    "\u0306": 9, "\u0304": 7, "\u030D": 8, "\u030B": 9,
  };
  const TONE_MARK_RE = /[\u0300\u0301\u0302\u0304\u0306\u030B\u030C\u030D]/g;

  /** 白話字的寫法換做台羅；本底就是台羅的袂變。 */
  function toTailoSpelling(base) {
    return base
      .replace(/hⁿ/g, "ⁿh")
      .replace(/o\u0358/g, "oo")
      .replace(/ⁿ/g, "nn")
      .replace(/ch/g, "ts")
      .replace(/oa/g, "ua")
      .replace(/oe/g, "ue")
      .replace(/eng/g, "ing")
      .replace(/ek/g, "ik")
      .replace(/oonn/g, "onn");
  }

  function encodeFinal(final) {
    if (PACKED_FINALS[final]) return PACKED_FINALS[final];
    for (const [coda, codaKey] of CODAS) {
      if (!final.endsWith(coda)) continue;
      const vowelKey = VOWELS[final.slice(0, final.length - coda.length)];
      if (vowelKey) return vowelKey + codaKey;
    }
    return null;
  }

  /** 一个音節 → { body, alias, tone }。拆袂出來（譬如英文）就回 null。 */
  function encodeSyllable(syllable) {
    const nfd = syllable.toLowerCase().normalize("NFD").replace(/\u0131/g, "i");
    const base = toTailoSpelling(nfd.replace(TONE_MARK_RE, "").normalize("NFC"));
    const mark = [...nfd].find((ch) => TONE_MARKS[ch]);
    const tone = mark ? TONE_MARKS[mark] : /[ptkh]$/.test(base) ? 4 : 1;
    for (const initial of INITIALS_BY_LENGTH) {
      if (!base.startsWith(initial)) continue;
      const final = base.slice(initial.length);
      const finalKeys = SYLLABIC[final] || encodeFinal(final);
      if (!finalKeys) continue;
      const body = INITIALS[initial] + finalKeys;
      let alias = null;
      if (FINAL_ALIASES[finalKeys]) alias = INITIALS[initial] + FINAL_ALIASES[finalKeys];
      else if (finalKeys.endsWith("lh")) alias = body.slice(0, -1);
      return { body, alias, tone: String(tone) };
    }
    return null;
  }

  /** 規段羅馬字轉輸入碼。速拍免拍連字符，聲調數字就會共音節分開。 */
  function encodeText(text) {
    let failed = false;
    const code = text.replace(/[\p{L}\p{M}]+/gu, (syllable) => {
      const encoded = encodeSyllable(syllable);
      if (!encoded) {
        failed = true;
        return "";
      }
      return encoded.body + encoded.tone;
    });
    return failed ? null : code.replace(/-+/g, "");
  }

  /** 題目的一个詞拆做音節，予 matchTyped 對照。 */
  function wordSyllables(roman) {
    return roman
      .normalize("NFC")
      .toLowerCase()
      .split(/-+/)
      .filter(Boolean)
      .map((syllable) => ({ roman: syllable, ...encodeSyllable(syllable) }));
  }

  function matchKeys(token, syllables, start, complete) {
    let rest = token;
    let index = start;
    let out = "";
    while (rest) {
      const syllable = syllables[index];
      if (!syllable) return { out: out + rest, index, ok: false };
      const { body, alias, tone } = syllable;
      const full = body + tone;
      const spelled = [full, alias && alias + tone].find((code) => code && rest.startsWith(code));
      if (spelled) {
        out += full;
        rest = rest.slice(spelled.length);
        index += 1;
        continue;
      }
      if (complete && /[14]/.test(tone) && (rest === body || rest === alias)) {
        return { out: out + full, index: index + 1, ok: true };
      }
      if (full.startsWith(rest)) return { out: out + rest, index, ok: true };
      if (alias && (alias + tone).startsWith(rest)) {
        return { out: out + full.slice(0, rest.length), index, ok: true };
      }
      return { out: out + rest, index, ok: false };
    }
    return { out, index, ok: true };
  }

  /**
   * 拍落去的一个詞，對照題目轉做標準輸入碼。
   * 會使是直接拍的齒（tj5wzn5），嘛會使是輸入法出的羅馬字（tâi-uân）。
   */
  function matchTyped(typed, syllables, complete) {
    const tokens = typed.normalize("NFC").toLowerCase().split(/-+/).filter(Boolean);
    let index = 0;
    let out = "";
    tokens.forEach((token, position) => {
      const closed = complete || position < tokens.length - 1;
      const syllable = syllables[index];
      if (syllable && token === syllable.roman) {
        // 無調號的音節可能猶咧拍，先莫補調號
        const marked = /[^a-z]/.test(token);
        out += closed || marked ? syllable.body + syllable.tone : syllable.body;
        index += 1;
        return;
      }
      const result = matchKeys(token, syllables, index, closed);
      if (!result.ok && !closed && syllable && syllable.roman.startsWith(token)) {
        out += syllable.body[0];
        return;
      }
      out += result.out;
      index = result.index;
    });
    return out;
  }

  // 逐齒代表的音：聲母、韻母、韻尾
  const KEY_SOUNDS = {
    q: "ia", w: "∅/oo", e: "e", r: "+r", t: "t/-un/-t", y: "th/ui", u: "u", i: "i", o: "o",
    p: "p/-in/-p", a: "a", s: "s/-ang", d: "kh/-an", f: "ph/iu", g: "g/au", h: "h/-h",
    j: "j/ai", k: "k/-k", l: "l/-nn", z: "ua", x: "tsh/-ng", c: "ts/-ong", v: "ng/io",
    b: "b/ue", n: "n/-ing/-n", m: "m/-m",
  };

  function keySound(key, system) {
    const sound = KEY_SOUNDS[key] || "";
    if (system !== "poj") return sound;
    return sound
      .replace("ts", "ch")
      .replace("ua", "oa")
      .replace("ue", "oe")
      .replace("-ing", "-eng")
      .replace("-nn", "-ⁿ")
      .replace("oo", "o\u0358");
  }

  return { encodeSyllable, encodeText, wordSyllables, matchTyped, keySound };
})();
