// index.html のインラインJS + questions.js をDOMスタブ上で実行して主要動線を検証する。
// 実行: node test\smoke.test.js （全項目PASSしてからpushすること）
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const answers = JSON.parse(fs.readFileSync(path.join(root, 'data', 'answers.json'), 'utf8'));
// index.html の最後の <script> がアプリ本体（前2つはローダ）
const appScripts = html.match(/<script>[\s\S]*?<\/script>/g);
const appJs = /<script>([\s\S]*)<\/script>/.exec(appScripts[appScripts.length - 1])[1];

// ---- スタブ ----
const lsData = {};
const localStorage = {
  getItem: k => (k in lsData ? lsData[k] : null),
  setItem: (k, v) => { lsData[k] = String(v); },
  removeItem: k => { delete lsData[k]; },
};
const elements = {};
function makeEl(id) {
  return { id, innerHTML: '', value: '', files: [], style: {}, textContent: '',
    classList: { add() {}, remove() {} },
    addEventListener() {}, setAttribute() {}, appendChild() {}, click() {}, remove() {}, scrollTo() {} };
}
const document = {
  getElementById: id => elements[id] || (elements[id] = makeEl(id)),
  createElement: tag => makeEl(tag),
  documentElement: { style: { setProperty() {} } },
  body: { appendChild() {} },
  addEventListener() {}, hidden: false,
};
const window = { scrollTo() {}, addEventListener() {}, navigator: {}, screen: { height: 800 }, innerHeight: 800 };
const navigator = {};
const location = { protocol: 'file:', hostname: '' };
const confirm = () => true;
let lastAlert = '';
const alert = m => { lastAlert = m; };
const URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} };
const Blob = class {};
const FileReader = class { readAsText() {} };

// マニフェスト＋各回ファイルを window に読み込む（アプリのローダ相当）
new Function('window', fs.readFileSync(path.join(root, 'questions', 'manifest.js'), 'utf8'))(window);
window.AP_QUESTIONS = [];
window.AP_EXAMS = [];
window.AP_REGISTER = function (meta, qs) { window.AP_EXAMS.push(meta); for (const q of qs) window.AP_QUESTIONS.push(q); };
for (const e of window.AP_MANIFEST.exams) {
  new Function('window', fs.readFileSync(path.join(root, 'questions', e.file), 'utf8'))(window);
}

// アプリ本体を評価して module.exports を取得
function boot() {
  const mod = { exports: {} };
  new Function('module', 'window', 'document', 'localStorage', 'navigator', 'location', 'confirm', 'alert', 'URL', 'Blob', 'FileReader',
    appJs)(mod, window, document, localStorage, navigator, location, confirm, alert, URL, Blob, FileReader);
  return mod.exports;
}
let api = boot();

// 1) 問題バンクの整合性（全問 正解=IPA公式解答例／選択肢4つ／解説は任意=解説なしは正解表示のみで出題）
assert(api.BANK.length >= 10, '問題バンクが読み込まれている: ' + api.BANK.length);
let explCount = 0;
for (const q of api.BANK) {
  const akey = q.id.replace(/-q\d+$/, '');  // 問IDから回キーを取得（令和r/平成h両対応）
  const off = answers[akey].answers[String(q.qnum)];
  assert.strictEqual(q.answer, off, `正解一致 ${q.id}: bank=${q.answer} official=${off}`);
  assert.deepStrictEqual(Object.keys(q.choices).sort().join(''), 'アイウエ'.split('').sort().join(''), `選択肢ア〜エ ${q.id}`);
  assert(q.text && q.text.length >= 5, `問題文あり ${q.id}`);
  if (q.explanation) { assert(q.explanation.length >= 40, `解説は40字以上 ${q.id}`); explCount++; }
  assert(['ア', 'イ', 'ウ', 'エ'].includes(q.answer), `正解がカナ ${q.id}`);
}
console.log(`OK 問題バンク: ${api.BANK.length}問／全問 正解がIPA解答例と一致・選択肢4・問題文あり（うち解説あり ${explCount}問）`);

// 1b) 上付き・下付き・インライン画像プレースホルダのレンダリング（構造保持パーサv2）
{
  const h = api.qTextHtml('log[[sub:10]]B と 10[[sup:-8]] と [[img:questions/img/x.png]] と 2^3 と [[u:商品コード]]');
  assert(h.includes('<sub>10</sub>'), '下付き [[sub:]]→<sub>');
  assert(h.includes('<sup>-8</sup>'), '上付き [[sup:]]→<sup>');
  assert(h.includes('<u>商品コード</u>'), '下線 [[u:]]→<u>（主キー等の下線表記）');
  assert(!h.includes('[[u:'), '下線プレースホルダの取りこぼしなし');
  assert(/<img src="questions\/img\/x\.png"/.test(h), 'インライン画像 [[img:]]→<img>');
  assert(h.includes('<sup>3</sup>'), 'キャレット表記 2^3→<sup>3</sup>');
  assert(!h.includes('[[sub:') && !h.includes('[[sup:'), 'プレースホルダの取りこぼしなし');
  // r2a問1: log の底（下付き）が保持されていること
  const r2q1 = api.BANK_BY_ID['r2a-q1'];
  assert(r2q1 && /log\[\[sub:\d+\]\]/.test(Object.values(r2q1.choices).join('')), 'r2a問1 選択肢に log の底（下付き）を保持');
}
console.log('OK 上付き/下付き/インライン画像のレンダリング（r2a問1のlog底を含む）');

// 1c) コードブロック [[code:...]] のレンダリング（等幅・折り返さない・改行/インデント保持）
{
  const h = api.qTextHtml('前文\n[[code:SELECT 学生番号\n　FROM 成績\n　WHERE R1.番号 = 1]]\n後文');
  assert(h.includes('<pre class="qcode">'), 'コードブロック [[code:]]→<pre class=qcode>');
  assert(h.includes('SELECT 学生番号') && h.includes('FROM 成績'), 'コード本文が保持される');
  assert(h.includes('　FROM'), '行頭インデント（全角空白）が保持される');
  assert(!h.includes('[[code:'), 'コードプレースホルダの取りこぼしなし');
  // 令和6年秋 問30（SQL問題）が整形保持されていること
  const r6q30 = api.BANK_BY_ID['r6a-q30'];
  assert(r6q30 && /\[\[code:[\s\S]*INNER JOIN/.test(r6q30.text), 'r6a問30 SQL文がコードブロックで保持されている');
  assert(r6q30 && r6q30.text.includes('〔a〕'), 'r6a問30 空欄aが視認できる〔a〕表現になっている');
}
console.log('OK コードブロック（SQL整形保持）のレンダリング（r6a問30を含む）');

// 1c2) 箇条書きの丸数字マーカー（①②③…）が保持される（本文の①〜⑥参照と対応が取れる）
{
  const r2q28 = api.BANK_BY_ID['r2a-q28'];
  assert(r2q28 && /①[\s\S]*②[\s\S]*③[\s\S]*④[\s\S]*⑤[\s\S]*⑥/.test(r2q28.text),
    'r2a問28 〔関係従属性〕の①〜⑥マーカーが保持されている');
  assert(!/・注文番号/.test(r2q28.text), '丸数字リストが「・」に潰れていない');
}
console.log('OK 箇条書きの丸数字マーカー保持（r2a問28の①〜⑥）');

// 1d) 習熟状況ドーナツ: 3区分の合計が収録総数と一致
{
  const s = api.masteryStats();
  assert.strictEqual(s.total, api.BANK.length, 'ドーナツ総数=収録問題数');
  assert.strictEqual(s.ok + s.weak + s.un, s.total, '正解+弱点+未実施=総数');
  const d = api.masteryDonutHtml();
  assert(d.includes('donut-wrap') && d.includes('正解') && d.includes('弱点') && d.includes('未実施'), 'ドーナツに3区分の凡例');
  assert(d.includes(String(s.total)), 'ドーナツ中央に総数');
}
console.log('OK 習熟状況ドーナツ（3区分内訳）');

// 1e) 年度別タブの見出し: h1=全体サマリ、年度別一覧の見出し=年度別サマリ、KPIに収録総数
{
  const v = api.viewSummary();
  assert(/<h1>全体サマリ<\/h1>/.test(v), 'h1見出しは「全体サマリ」');
  assert(/<h2>年度別サマリ<\/h2>/.test(v), '年度別一覧の見出しは「年度別サマリ」');
  assert(!/<h1>年度別サマリ<\/h1>/.test(v), 'h1に「年度別サマリ」を重複させない');
  assert(v.includes('収録'), 'KPIに収録（総数）を表示');
}
console.log('OK 年度別タブ 見出し修正＋収録KPI');

// 2) 全タブが描画される
for (const t of ['home', 'cal', 'summary', 'practice', 'settings']) {
  api.go(t);
  assert(elements.main.innerHTML.length > 80, t + ' 画面が描画される');
}
console.log('OK 全タブ描画');

// 3) カウントダウン（既定 2027-02-06 = 令和8年度後期 科目A開始）
const d = api.daysUntilExam();
assert(typeof d === 'number', 'カウントダウンが数値');
assert.strictEqual(api.store.examDate, '2027-02-06', '既定試験日');
console.log('OK カウントダウン: 既定 2027-02-06 / あと ' + d + '日');

// 3b) 試験日変更: input（iOSでchangeが来ない場合）だけでも保存され、ホームに反映される
api.go('settings');
api.setExamDate('2099-01-02', true);
assert.strictEqual(api.store.examDate, '2099-01-02', 'input(quiet)でも試験日が保存される');
assert.strictEqual(JSON.parse(localStorage.getItem(api._ls)).examDate, '2099-01-02', 'localStorageにも保存される');
api.go('home');
assert(elements.main.innerHTML.includes('2099-01-02'), 'ホームに新しい試験日が表示される');
api.setExamDate('', true);
assert.strictEqual(api.store.examDate, '2099-01-02', '空値（ピッカーのクリア）では上書きしない');
// 過去の日付（月日だけ変えて年が去年/今年のまま）は翌年以降の同月日に直す
const ty = Number(api.todayISO().slice(0, 4));
const past = api.addDays(api.todayISO(), -30);
api.setExamDate(past);
assert(api.store.examDate > api.todayISO(), '過去日は未来日に補正される: ' + api.store.examDate);
assert.strictEqual(api.store.examDate.slice(5), past.slice(5), '補正後も月日は維持');
assert(api.daysUntilExam() > 0, '補正後はカウントダウン表示');
api.go('home');
assert(!elements.main.innerHTML.includes('お疲れさま'), '補正後のホームは「お疲れさま」にならない');
api.setExamDate('0002-02-06', true);
assert.notStrictEqual(api.store.examDate, '0002-02-06', '年の入力途中値は無視');
api.setExamDate((ty - 1) + '-02-29');   // うるう日→存在しない年は2/28
assert(/^\d{4}-02-2[89]$/.test(api.store.examDate), 'うるう日の補正: ' + api.store.examDate);
api.resetExam();
assert.strictEqual(api.store.examDate, '2027-02-06', '既定に戻せる');
// 旧既定（前期 2026-10-28 のまま未変更）は新既定へ移行。利用者が変えた日付・名前は保持
assert.strictEqual(api.migrate({ examDate: '2026-10-28', examName: '応用情報 前期(科目A)', logs: [] }).examDate, '2027-02-06', '旧既定→新既定');
assert.strictEqual(api.migrate({ examDate: '2026-10-28', examName: '自分の試験', logs: [] }).examDate, '2026-10-28', '利用者設定は保持');
// 過去日が保存済みのホームは「次の試験日に更新」ボタンを出し、押すと既定へ
api.store.examDate = '2026-02-01'; api.go('home');
assert(elements.main.innerHTML.includes('次の試験日'), '過去日のホームに更新ボタン');
api.resetExam(); api.go('home');
assert(elements.main.innerHTML.includes('試験まであと'), '更新後はカウントダウン');
console.log('OK 試験日変更（input保存→ホーム反映・過去日補正・旧既定移行）');

// 4) 手動ログ追加 → グラフ系列に反映
api.startAdd(api.todayISO());
api.formSet('part', 'am'); api.formSet('total', '10'); api.formSet('correct', '7');
api.saveForm();
assert.strictEqual(api.store.logs.filter(l => l.source === 'manual').length, 1, '手動ログ1件');
assert(Math.round(api.partAgg('am').rate) === 70, '午前サマリ 70%');
console.log('OK 手動ログ追加 → 午前サマリ(partAgg)に反映（70%）');

// 5) 演習: 令和6年秋を開始 → 正解を選ぶ → 記録・習熟が更新（未挑戦→正解）
api.pickExam('6_aki');
api.startPractice('year');
const r6aCount = api.BANK.filter(q => q.year === 6 && q.term === 'aki').length;
assert(api.state.practice && api.state.practice.queue.length === r6aCount, '年度演習キュー=令和6年秋の収録数');
const q0 = api.BANK_BY_ID[api.state.practice.queue[0]];
api.answerQuiz(q0.answer);   // 正解
assert(api.state.practice.picked === q0.answer, '解答が記録される');
assert(api.isOk(q0.id) && api.statusOf(q0.id) === 'ok', '初正解で status=ok（正解）');
assert(api.isAttempted(q0.id), '挑戦済み');
const pracLog = api.store.logs.find(l => l.source === 'practice' && l.part === 'am');
assert(pracLog && pracLog.total === 1 && pracLog.correct === 1, '演習が学習ログに自動連携');
console.log('OK 演習: 未挑戦→正解 で status=ok＋学習ログ自動連携');

// 6) 不正解 → 弱点入り → 復習で連続2回正解すると「正解」に戻る（克服ラベルなし）
api.nextQuiz();
const q1 = api.BANK_BY_ID[api.state.practice.queue[api.state.practice.idx]];
const wrong = ['ア', 'イ', 'ウ', 'エ'].find(k => k !== q1.answer);
api.answerQuiz(wrong);       // 不正解
assert(api.isWeak(q1.id) && api.statusOf(q1.id) === 'weak', '不正解で弱点入り');
assert(!api.isOk(q1.id), 'まだ正解ではない');
api.applyResult(q1.id, true);
assert(api.isWeak(q1.id), '1回正解ではまだ弱点');
api.applyResult(q1.id, true);
assert(api.isOk(q1.id) && !api.isWeak(q1.id), '連続2回正解で status=ok（正解）へ');
console.log('OK 弱点→復習で連続2回正解→正解ステータスへ復帰');

// 7) 復習モードは弱点のみを対象にする
api.resetProgress();
const qa = api.BANK[0], qb = api.BANK[1];
api.applyResult(qa.id, false);   // qaを弱点化
api.startPractice('review');
assert(api.state.practice.queue.length === 1 && api.state.practice.queue[0] === qa.id, '復習は弱点1問のみ');
console.log('OK 復習モード: 弱点のみ出題');

// 8) 過去問道場URL（照合リンク）の形式
assert.strictEqual(api.dojoUrl({ year: 6, term: 'aki', part: 'am', qnum: 10 }), 'https://www.ap-siken.com/kakomon/06_aki/q10.html', '午前URL');
assert.strictEqual(api.dojoUrl({ year: 6, term: 'aki', part: 'pm', qnum: 1 }), 'https://www.ap-siken.com/kakomon/06_aki/pm01.html', '午後URL');
assert.strictEqual(api.dojoUrl({ year: 29, term: 'haru', part: 'am', qnum: 5 }), 'https://www.ap-siken.com/kakomon/29_haru/q5.html', '平成29春URL');
assert.strictEqual(api.dojoUrl({ year: 23, term: 'haru', part: 'am', qnum: 1 }), 'https://www.ap-siken.com/kakomon/23_toku/q1.html', '平成23春は特別(23_toku)');
console.log('OK 道場URL形式: 令和6秋q10 / 午後pm01 / 平成29春q5 / 平成23春=23_toku');
// 8b) 元号ラベル（令和/平成・元年表記）
assert.strictEqual(api.examLabel(1, 'aki'), '令和元年秋', '令和元年秋ラベル');
assert.strictEqual(api.examLabel(6, 'aki'), '令和6年秋', '令和6年秋ラベル');
assert.strictEqual(api.examLabel(31, 'haru'), '平成31年春', '平成31年春ラベル');
assert.strictEqual(api.examLabel(23, 'haru'), '平成23年春', '平成23年春ラベル');
console.log('OK 元号ラベル: 令和元年/令和6年/平成31年/平成23年');

// 9) 解説がUI（結果画面）に表示される
api.resetProgress();
api.pickExam('6_aki'); api.startPractice('year'); api.go('practice');
const p9 = api.state.practice;
const q9 = p9.queue.map(id => api.BANK_BY_ID[id]).find(q => q.explanation); // 解説ありの問を選ぶ
p9.idx = p9.queue.indexOf(q9.id); p9.picked = null; api.render();
api.answerQuiz(['ア', 'イ', 'ウ', 'エ'].find(k => k !== q9.answer));  // 不正解でも正解＋解説が出る
assert(elements.main.innerHTML.includes('解説') && elements.main.innerHTML.includes('AIが生成'), '結果画面に解説＋AI注記');
assert(elements.main.innerHTML.includes('道場で照合'), '結果画面に道場照合リンク');
// 解説なし問題は「準備中」プレースホルダを表示（AI注記は出さない）
const qn = p9.queue.map(id => api.BANK_BY_ID[id]).find(q => !q.explanation);
if (qn) {
  p9.idx = p9.queue.indexOf(qn.id); p9.picked = null; api.render();
  api.answerQuiz(qn.answer);
  assert(elements.main.innerHTML.includes('解説は準備中') && !elements.main.innerHTML.includes('AIが生成'), '解説なし問はプレースホルダ表示');
}
api.endPractice();
console.log('OK 解説UI表示＋AI生成の注記／解説なしはプレースホルダ');

// 9b) PC幅の2列レイアウト: 演習中だけ main に wide クラス、問題文=左列(qleft)／選択肢・解説=右列(qright)
api.pickExam('6_aki'); api.startPractice('year'); api.go('practice');
assert.strictEqual(elements.main.className, 'wide', '演習中は main.wide');
const qh = elements.main.innerHTML;
assert(qh.includes('class="card qgrid"') && qh.includes('class="qleft"') && qh.includes('class="qright"'), '問題は qgrid（左右2列の器）');
assert(qh.indexOf('class="qtext"') > qh.indexOf('class="qleft"') && qh.indexOf('class="qtext"') < qh.indexOf('class="qright"'), '問題文は左列');
assert(qh.indexOf('class="choice') > qh.indexOf('class="qright"'), '選択肢は右列');
api.answerQuiz(api.BANK_BY_ID[api.state.practice.queue[0]].answer);
assert(elements.main.innerHTML.indexOf('class="verdict') > elements.main.innerHTML.indexOf('class="qright"'), '正誤・解説は右列');
api.endPractice();
assert.strictEqual(elements.main.className, 'mid', '演習トップは mid（2列）');
assert(elements.main.innerHTML.includes('class="cols2"'), '演習トップは cols2');
api.go('summary');
assert.strictEqual(elements.main.className, 'wide', '年度別は wide');
assert(elements.main.innerHTML.includes('class="card exgrid"'), '年度別は exgrid（回を横並び）');
api.go('settings');
assert.strictEqual(elements.main.className, 'mid', '設定は mid（2列）');
const st = elements.main.innerHTML;
assert(st.includes('class="cols2"') && st.indexOf('試験日') < st.indexOf('クラウド自動バックアップ'), '設定は cols2（左=試験日・統計／右=バックアップ・データ）');
api.go('home');
assert.strictEqual(elements.main.className, '', 'ホームは従来幅');
api.go('cal');
assert.strictEqual(elements.main.className, '', 'カレンダーは従来幅');
// 9c) 年度別: 全体の正答率（正解÷挑戦済み）KPI と、回ごとの正答率ピル
api.resetProgress();
api.go('summary');
assert(elements.main.innerHTML.includes('class="sumstats"') && elements.main.innerHTML.includes('正答率'), '全体サマリに正答率KPI（5項目）');
assert(/kpi acc"><div class="v ">—/.test(elements.main.innerHTML), '未挑戦なら正答率は —');
assert(!elements.main.innerHTML.includes('accpill'), '未挑戦の回に正答率ピルは出さない');
const accQs = api.BANK.filter(q => q.year === 6 && q.term === 'aki').slice(0, 4);
accQs.forEach((q, i) => api.applyResult(q.id, i < 3));   // 3問正解・1問不正解 → 75%
api.go('summary');
const sh = elements.main.innerHTML;
assert(sh.includes('<div class="v accv-ok">75<small>%</small>'), '全体正答率 3/4=75%（60%以上は緑）');
assert(sh.includes('<span class="accpill accv-ok">正答率75%</span>'), '令和6年秋の行に正答率75%');
assert.strictEqual(api.accRate(1, 4), 25, 'accRate 1/4=25');
assert.strictEqual(api.accRate(0, 0), null, 'accRate 未挑戦=null');
api.resetProgress();
console.log('OK PC幅レイアウト（問題=左右2列・年度別=横並び・演習トップ/設定=2列・ホーム/カレンダーは従来幅）');

// 10) 設定に AI解説の免責＋出典、クラウド自動バックアップUI、収録一覧は撤去
api.go('settings');
const sHtml = elements.main.innerHTML;
assert(sHtml.includes('解説はAI') && sHtml.includes('IPA'), '設定に免責＋出典');
assert(sHtml.includes('クラウド自動バックアップ') && sHtml.includes('かんたん設定コード'), '設定にクラウドバックアップUI');
assert(sHtml.includes('バックアップをエクスポート') && sHtml.includes('すべてのデータを削除'), '設定にJSON入出力＋全削除');
assert(!sHtml.includes('収録している過去問'), '設定から収録一覧を撤去（年度別タブと重複解消）');
console.log('OK 設定: AI免責＋出典／クラウドバックアップUI／収録一覧撤去');

// 11) 移行: v1/v2データ（旧習熟スキーマ）→ v3（notes廃止・status化・source補完）
lsData['apstudy.v1'] = JSON.stringify({
  version: 2, examDate: '2026-10-28', examName: 'x',
  logs: [{ date: '2026-07-01', part: 'am', total: 5, correct: 3 }],
  mastery: {
    'r6a-q4': { seen: 3, correctStreak: 2, wrong: true },   // 旧「克服」→ ok
    'r6a-q6': { seen: 1, correctStreak: 0, wrong: true },   // 旧「弱点」→ weak
    'r6a-q7': { seen: 2, correctStreak: 0, wrong: false }   // seenのみ → ok
  },
  notes: [{ id: 'n1' }]
});
api = boot();
assert.strictEqual(api.store.version, 3, 'v3へ移行');
assert(!('notes' in api.store), '旧notes削除');
assert.strictEqual(api.store.logs[0].source, 'manual', 'source補完');
assert.strictEqual(api.statusOf('r6a-q4'), 'ok', '旧克服→正解');
assert.strictEqual(api.statusOf('r6a-q6'), 'weak', '旧弱点→弱点');
assert.strictEqual(api.statusOf('r6a-q7'), 'ok', 'seenのみ→正解');
console.log('OK 移行 v2→v3（notes廃止・習熟スキーマ変換・source補完）');

// 12) 「わからない」= 不正解扱い（弱点行き・正答率も不正解計上）＋結果画面表示
api.resetProgress();
api.pickExam('6_aki'); api.startPractice('year'); api.go('practice');
const qu = api.BANK_BY_ID[api.state.practice.queue[0]];
const pB = api.store.logs.find(l => l.source === 'practice' && l.part === qu.part && l.date === api.todayISO()) || { total: 0, correct: 0 };
const tB = pB.total, cB = pB.correct;
api.answerQuiz(api.UNKNOWN);
assert.strictEqual(api.state.practice.picked, api.UNKNOWN, '「わからない」が選択として記録');
assert(api.isWeak(qu.id), '「わからない」は弱点入り');
const pA = api.store.logs.find(l => l.source === 'practice' && l.part === qu.part && l.date === api.todayISO());
assert(pA.total === tB + 1 && pA.correct === cB, '正答率は不正解計上（totalのみ+1）');
assert(elements.main.innerHTML.includes('わからない'), '選択肢にわからないが表示される');
assert(elements.main.innerHTML.includes('正解:') && elements.main.innerHTML.includes('解説'), '結果画面に正解＋解説');
console.log('OK 「わからない」=不正解扱い（弱点・不正解計上）＋正解/解説表示');

// 13) 中断・再開: セッションがlocalStorageに保存され、再起動後に続きから
api.resetProgress();
api.pickExam('6_aki'); api.startPractice('year');
api.answerQuiz(api.BANK_BY_ID[api.state.practice.queue[0]].answer);
api.nextQuiz();                          // idx=1 まで進める
assert(api.validSession() && api.store.session.idx === 1, 'セッションが保存されidx=1');
api = boot();                            // アプリ再起動をシミュレート
assert(api.validSession() && api.store.session.idx === 1, '再起動後もセッション永続');
api.go('practice');
assert(elements.main.innerHTML.includes('前回の続きから'), '演習トップに再開ボタン');
api.resumeSession();
assert(api.state.practice && api.state.practice.idx === 1, '中断した問題から再開');
console.log('OK 中断・再開: セッション永続化→続きから再開');

// 14) 年度別進捗の集計＋UI
api.resetProgress();
api.pickExam('6_aki'); api.startPractice('year');
const cur = () => api.BANK_BY_ID[api.state.practice.queue[api.state.practice.idx]];
let cx = cur(); api.answerQuiz(cx.answer); api.nextQuiz();                                   // 正解1
let cy = cur(); api.answerQuiz(['ア', 'イ', 'ウ', 'エ'].find(k => k !== cy.answer)); api.nextQuiz(); // 弱点1
const pr = api.examProgress(6, 'aki');
assert(pr.included === r6aCount && pr.correct === 1 && pr.weak === 1 && pr.attempted === 2, '進捗集計: 令和6年秋で 正解1/弱点1/挑戦2');
api.endPractice(); api.go('summary');
assert(elements.main.innerHTML.includes('pbar'), '年度別サマリに進捗バー表示');
console.log('OK 年度別進捗: 集計＋プログレスバー表示');

// 15) 年度別タブ（旧グラフ）＝年度別サマリ、年度タップでその回の弱点復習
api.resetProgress();
const wq = api.BANK.find(q => q.year === 6 && q.term === 'aki');
api.applyResult(wq.id, false);                  // r6a に弱点を1つ作る
api.go('summary');
const smHtml = elements.main.innerHTML;
assert(smHtml.includes('年度別サマリ') && smHtml.includes('pbar'), '年度別タブに進捗バー');
assert(smHtml.includes("startYearReview(6,'aki')"), '弱点ある回はタップで復習開始');
assert(!smHtml.includes('<svg'), '折れ線グラフSVGは廃止');
api.startYearReview(6, 'aki');
assert(api.state.tab === 'practice' && api.state.practice.mode === 'review', '年度別復習が開始');
assert(api.state.practice.queue.length === 1 && api.state.practice.queue[0] === wq.id, 'その回の弱点のみ出題');
assert(api.validSession(), '年度別復習も中断・再開可能');
api.endPractice();
api.startYearReview(5, 'aki');                    // 収録なし=弱点0 → 開始しない
assert(api.state.practice === null, '弱点0の回はタップしても開始しない');
console.log('OK 年度別タブ＝サマリ／年度タップ復習（弱点のみ・中断再開・0件は非開始・SVG廃止）');

// 15b) 年度別タブ「未回答問題を実施」: その回の未挑戦問題だけを出題（0件は非活性・非開始・中断再開可）
api.resetProgress();
const r6qs = api.BANK.filter(q => q.year === 6 && q.term === 'aki');
api.applyResult(r6qs[0].id, true);                 // 1問だけ挑戦済みにする
api.go('summary');
const suHtml = elements.main.innerHTML;
assert(suHtml.includes("startYearUnanswered(6,'aki')"), '未回答がある回に「未回答問題を実施」ボタン');
assert(suHtml.includes('未回答問題を実施'), 'ボタン文言が表示される');
api.startYearUnanswered(6, 'aki');
assert(api.state.tab === 'practice' && api.state.practice.mode === 'unanswered', '未回答モードで演習開始');
assert(api.state.practice.queue.length === r6qs.length - 1, '挑戦済みを除いた未回答のみキューに入る');
assert(api.state.practice.queue.every(id => !api.isAttempted(id)), 'キューは全て未挑戦の問題');
assert(api.validSession(), '未回答モードも中断・再開できる');
api.endPractice();
r6qs.forEach(q => api.applyResult(q.id, true));    // 全問挑戦済み → 未回答0
api.startYearUnanswered(6, 'aki');
assert(api.state.practice === null, '未回答0の回はボタンを押しても開始しない');
api.go('summary');
assert(elements.main.innerHTML.includes('未回答なし') && /<button[^>]*disabled[^>]*>未回答なし/.test(elements.main.innerHTML), '未回答0はボタン非活性＋「未回答なし」表示');
console.log('OK 年度別「未回答問題を実施」（未挑戦のみ出題・0件は非活性/非開始・中断再開）');

// 15c) セット完了画面: 同じ回のセットを最後まで解いたら、その回全体の正解数・正答率を表示（中断→再開して完了した場合も）
api.resetProgress();
{
  const qs = api.BANK.filter(q => q.year === 6 && q.term === 'aki');
  // 既に3問解いてある（2問正解・1問弱点）状態から、未回答セットを開始
  api.applyResult(qs[0].id, true); api.applyResult(qs[1].id, true); api.applyResult(qs[2].id, false);
  api.startYearUnanswered(6, 'aki');
  const n = api.state.practice.queue.length;
  assert.strictEqual(n, qs.length - 3, '未回答のみ出題');
  // 途中まで解いて中断→再開
  const half = Math.floor(n / 2);
  const answerOne = correct => {
    const q = api.BANK_BY_ID[api.state.practice.queue[api.state.practice.idx]];
    api.answerQuiz(correct ? q.answer : api.UNKNOWN); api.nextQuiz();
  };
  for (let i = 0; i < half; i++) answerOne(i % 2 === 0);
  api.endPractice();
  assert(api.validSession(), '中断後もセッションが残る');
  api.resumeSession();
  for (let i = half; i < n; i++) answerOne(i % 2 === 0);
  const h = elements.main.innerHTML;
  assert(h.includes('セット完了'), '完了画面');
  assert(h.includes('令和6年秋 全体の成績'), 'その回全体の成績を表示');
  const okSet = Math.ceil(n / 2);   // 偶数番目を正解にした
  const pr = api.examProgress(6, 'aki');
  assert.strictEqual(pr.attempted, qs.length, '最後まで解いて全問挑戦済み');
  assert.strictEqual(pr.correct, 2 + okSet, '回全体の正解数＝以前の正解＋今回の正解');
  const acc = api.accRate(pr.correct, pr.attempted);
  assert(h.includes(`>${acc}<small>%</small>`), '回全体の正答率（正解÷挑戦済み）');
  assert(h.includes(`>${pr.correct}<small>問</small>`) && h.includes(`>${pr.weak}<small>問</small>`), '回全体の正解・弱点数');
  assert(h.includes(`今回のセット: <b>${n}問中 ${okSet}問正解</b>`), '中断・再開をまたいだ今回のセット成績');
  assert(h.includes('pbar'), '進捗バー');
  api.endPractice();
  // 複数の回が混ざるランダム出題は回全体の成績を出さない
  api.state.practice = { mode: 'random', label: 'ランダム出題', queue: [qs[0].id, api.BANK.find(q => !(q.year === 6 && q.term === 'aki')).id], idx: 2, picked: null, nOk: 1, nAns: 2 };
  api.go('practice');
  assert(elements.main.innerHTML.includes('セット完了') && !elements.main.innerHTML.includes('全体の成績'), '複数回混在は回全体の成績なし');
  api.endPractice();
  // 旧形式セッション（nOk/nAnsなし）を再開して完了: 回全体の成績は出す・セット成績は出さない
  api.resetProgress();
  api.store.session = { mode: 'year', label: '令和6年秋', queue: [qs[0].id], idx: 0, picked: null };
  api.resumeSession(); answerOne(true);
  assert(elements.main.innerHTML.includes('全体の成績') && !elements.main.innerHTML.includes('今回のセット'), '旧セッションは回全体の成績のみ');
  api.endPractice();
}
console.log('OK セット完了画面（回全体の正解数・正答率・今回のセット成績・中断再開）');

// 16) ホームから「直近の記録」を撤去（データ自体は保持・カレンダーでは表示）
api.go('home');
assert(!elements.main.innerHTML.includes('直近の記録'), 'ホームに直近の記録セクションなし');
assert(api.store.logs.length > 0, '学習ログのデータ自体は保持');
api.calSelect(api.todayISO()); api.go('cal');
assert(elements.main.innerHTML.includes('の記録'), 'カレンダーでは日別の記録を表示');
console.log('OK ホームの直近の記録を撤去（データ保持・カレンダーで利用）');

// 16b) 図表画像つき問題のUI表示（img対応）
api.resetProgress();
api.pickExam('6_aki'); api.startPractice('year'); api.go('practice');
const iq = api.BANK_BY_ID[api.state.practice.queue[0]]; const origImg = iq.img;
iq.img = 'questions/img/_test.png';
api.render();
assert(elements.main.innerHTML.includes('class="qimg"') && elements.main.innerHTML.includes('questions/img/_test.png'), '図表画像が表示される');
iq.img = origImg; api.endPractice();
// 実データ: 令和7年秋に図表つき問題(img)が収録されている
assert(api.BANK.some(q => q.hasImage && q.img && q.img.indexOf('questions/img/') === 0), '図表つき問題(img)が実データに存在');
console.log('OK 図表画像つき問題のUI表示（img対応・実データに図表問収録）');

// 16c) 選択肢が図の問題: choiceImages（肢別画像）／choicesImage（合成1枚）のUI表示
{
  // 肢別画像（choiceImages）
  const percQ = api.BANK.find(q => q.choiceImages);
  assert(percQ, '肢別画像問題(choiceImages)が実データに存在');
  assert(['ア', 'イ', 'ウ', 'エ'].every(k => percQ.choiceImages[k] && percQ.choiceImages[k].indexOf('questions/img/') === 0), 'choiceImagesはア〜エ4肢の画像パス');
  api.resetProgress();
  api.state.practice = { mode: 'random', label: 't', queue: [percQ.id], idx: 0, picked: null };
  api.go('practice');
  assert(elements.main.innerHTML.includes('class="choice-img"') && elements.main.innerHTML.includes(percQ.choiceImages['ア']), '肢別画像が各選択肢に表示される');
  api.answerQuiz(percQ.answer);
  assert(api.state.practice.picked === percQ.answer, '肢別画像問題でも解答できる');
  api.endPractice();
  // 合成1枚（choicesImage）
  const compQ = api.BANK.find(q => q.choicesImage);
  assert(compQ, '合成画像問題(choicesImage)が実データに存在');
  api.state.practice = { mode: 'random', label: 't', queue: [compQ.id], idx: 0, picked: null };
  api.go('practice');
  assert(elements.main.innerHTML.includes('class="choices-composite"') && elements.main.innerHTML.includes(compQ.choicesImage), '合成選択肢画像が表示される');
  api.answerQuiz(compQ.answer);
  assert(api.state.practice.picked === compQ.answer, '合成画像問題でも解答できる');
  api.endPractice();
}
console.log('OK 選択肢が図の問題（肢別choiceImages・合成choicesImage）のUI表示・解答');

// 17) クラウド同期（起動・復帰・保存時・定期。端末間はマージ）
(async () => {
  // GitHub contents API の簡易フェイク（sha付き・古いshaのPUTは409）
  const cloud = { text: null, sha: null, n: 0, puts: 0, gets: [] };
  const b64 = t => Buffer.from(t, 'utf8').toString('base64');
  global.fetch = async (url, opts = {}) => {
    if (!opts.method) {
      cloud.gets.push(opts.cache);
      if (cloud.text === null) return { status: 404, ok: false, json: async () => ({}) };
      return { status: 200, ok: true, json: async () => ({ sha: cloud.sha, content: b64(cloud.text) }) };
    }
    const body = JSON.parse(opts.body);
    if (cloud.text !== null && body.sha !== cloud.sha) return { ok: false, status: 409, json: async () => ({}) };
    cloud.text = Buffer.from(body.content, 'base64').toString('utf8'); cloud.sha = 's' + (++cloud.n); cloud.puts++;
    return { ok: true, status: 200, json: async () => ({}) };
  };
  delete lsData['apstudy.cloudToken']; delete lsData['apstudy.cloudMeta'];
  let r = await api.cloudBackup();
  assert.strictEqual(r.skipped, 'no-token', 'トークン未設定はスキップ');
  lsData['apstudy.cloudToken'] = 'testtoken';
  r = await api.cloudBackup();
  assert(r.ok && r.pushed && cloud.puts === 1, 'クラウド未作成なら手元をアップロード');
  r = await api.cloudBackup();
  assert(r.ok && !r.pushed && cloud.puts === 1, '同じ内容なら再アップロードしない（無駄なコミットを作らない）');
  r = await api.cloudBackup(true);
  assert(r.ok && cloud.puts === 2, '「今すぐバックアップ」(force)は同じ内容でもアップロード');
  assert(JSON.parse(lsData['apstudy.cloudMeta']).lastAt, '最終同期時刻を記録');
  assert(cloud.gets.every(c => c === 'no-store'), 'GETはcache:no-store（422対策）');
  assert(api.cloudSettingsHtml().includes('10分ごと') && api.cloudSettingsHtml().includes('最終同期'), '設定画面に同期仕様と最終同期');
  console.log('OK クラウド同期: 未作成→作成・差分なしはスキップ・force・no-store');

  // 17b) 2端末シナリオ: 端末A（よく使う）と端末B（古い）が別々に解いても、両方の解答が残る
  const qs = api.BANK.slice(0, 6).map(q => q.id);
  const mk = (mastery, logs, extra) => Object.assign(api.defaultStore(), { mastery, logs }, extra || {});
  // 旧データ（時刻なし）: A=4問, B=2問（qs[0]は両方にあり、Aは正解・Bは弱点）
  const devA = mk({ [qs[0]]: { status: 'ok', correctStreak: 0 }, [qs[1]]: { status: 'ok', correctStreak: 0 }, [qs[2]]: { status: 'weak', correctStreak: 0 }, [qs[3]]: { status: 'ok', correctStreak: 0 } },
    [{ id: 'la', date: '2026-12-01', part: 'am', total: 10, correct: 7, memo: '', source: 'practice' }]);
  const devB = mk({ [qs[0]]: { status: 'weak', correctStreak: 0 }, [qs[4]]: { status: 'weak', correctStreak: 0 } },
    [{ id: 'lb', date: '2026-07-20', part: 'am', total: 2, correct: 1, memo: '', source: 'practice' }]);
  let m = api.mergeStores(devB, devA);
  assert.strictEqual(Object.keys(m.mastery).length, 5, '旧データ同士のマージ: 両端末の問題を合算（4+2-重複1=5）');
  assert.strictEqual(m.mastery[qs[0]].status, 'ok', '時刻なしの重複は記録件数の多い端末（よく使う端末）を優先');
  assert.strictEqual(m.logs.length, 2, 'ログも両端末分を合算');
  assert.strictEqual(api.syncKey(api.mergeStores(devA, devB)), api.syncKey(m), 'どちらの端末で先にマージしても同じ結果');
  // 時刻つき: 新しい方を採用
  const t0 = Date.now();
  const x = mk({ [qs[0]]: { status: 'weak', correctStreak: 0, t: t0 + 10 } }, []);
  const y = mk({ [qs[0]]: { status: 'ok', correctStreak: 0, t: t0 } }, []);
  assert.strictEqual(api.mergeStores(y, x).mastery[qs[0]].status, 'weak', '同じ問題は更新時刻の新しい方');
  // 削除の伝搬（削除後に更新されていないログは復活しない）
  const del = mk({}, [], { deletedLogs: { la: t0 } });
  assert.strictEqual(api.mergeStores(del, devA).logs.length, 0, '他端末で削除したログは復活しない');
  // メモの更新・削除
  const mA = mk({}, [], { qmemo: { [qs[0]]: '古いメモ' }, qmemoT: { [qs[0]]: t0 } });
  const mB = mk({}, [], { qmemo: {}, qmemoT: { [qs[0]]: t0 + 5 } });
  assert(!(qs[0] in api.mergeStores(mA, mB).qmemo), 'メモ削除も新しい方が伝わる');
  // リセット・インポート等（epochが新しい側）は丸ごと置き換え、sessionは端末ごと
  const rst = mk({}, devA.logs, { epoch: t0, session: null });
  const old = Object.assign(api.defaultStore(), devB, { session: { mode: 'random', label: 'x', queue: [qs[0]], idx: 0, picked: null } });
  m = api.mergeStores(old, rst);
  assert(Object.keys(m.mastery).length === 0 && m.epoch === t0, 'リセット（新しいepoch）は他端末にも反映');
  assert(m.session && m.session.queue[0] === qs[0], '中断セッションは端末ローカルのまま');
  // 同期の実働: クラウド=端末Aの内容、この端末=端末B → 同期で両方の分が手元とクラウドに入る
  cloud.text = JSON.stringify(devA); cloud.sha = 'sa';
  api.store = api.normalize(JSON.parse(JSON.stringify(devB)));
  r = await api.cloudBackup();
  assert(r.ok && r.pulled && r.pushed, '同期: 取り込み＋アップロード');
  assert.strictEqual(Object.keys(api.store.mastery).length, 5, '手元に他端末の分を取り込み');
  assert.strictEqual(Object.keys(JSON.parse(cloud.text).mastery).length, 5, 'クラウドにも合算版');
  assert(JSON.parse(lsData['apstudy.v1']).mastery[qs[1]], '取り込みはlocalStorageにも保存');
  // 同時更新（409）: 取り直して再マージ→再試行
  const realFetch = global.fetch; let first = true;
  global.fetch = async (url, opts = {}) => {
    if (opts.method && first) { first = false; const c = JSON.parse(cloud.text); c.mastery[qs[5]] = { status: 'ok', correctStreak: 0, t: Date.now() }; cloud.text = JSON.stringify(c); cloud.sha = 'other'; }
    return realFetch(url, opts);
  };
  api.applyResult(qs[2], true);
  r = await api.cloudBackup();
  global.fetch = realFetch;
  assert(r.ok && r.pushed, '409（他端末と同時更新）は取り直して再試行で成功');
  const fin = JSON.parse(cloud.text).mastery;
  assert(fin[qs[5]] && fin[qs[2]].correctStreak === 1 && fin[qs[2]].t, '同時更新でも両端末の解答が残る');
  // 演習ログは端末ごと（同じ日に両端末で解いても回数が合算される）
  const before = api.store.logs.length;
  api.recordPracticeAnswer('am', true);
  const nl = api.store.logs[api.store.logs.length - 1];
  assert(api.store.logs.length === before + 1 && nl.dev === api.deviceId() && nl.u, '演習ログに端末IDと更新時刻');
  // 新フィールドの移行（旧データに無くても補完）
  const mig = api.normalize({ version: 3, logs: [], mastery: {} });
  assert(mig.qmemoT && mig.deletedLogs && mig.epoch === 0 && mig.settingsT === 0, '同期用フィールドを移行で補完');
  console.log('OK 端末間マージ同期（合算・新しい方優先・削除/メモ伝搬・リセット伝搬・409再試行・端末別ログ・移行）');

  // 18) かんたん設定コード（6桁→トークン復号）の往復。実コード・実トークンは使わずテスト専用暗号文で検証
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const km = await crypto.subtle.importKey('raw', enc.encode('123456'), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode('github_pat_TESTTOKEN')));
  const blob = Buffer.concat([salt, iv, ct]).toString('base64');
  assert.strictEqual(await api.decryptWithPin('123456', blob), 'github_pat_TESTTOKEN', '正しいコードで復号できる');
  let pinFailed = false;
  try { await api.decryptWithPin('000000', blob); } catch (e) { pinFailed = true; }
  assert(pinFailed, '誤ったコードは復号失敗（AES-GCM認証エラー）');
  console.log('OK かんたん設定コード（復号往復・誤コード検出）');

  console.log('\n=== 全27項目 PASS ===');
})().catch(e => { console.error(e); process.exit(1); });
