import pw from 'playwright';
const { chromium } = pw;
const BASE = 'http://127.0.0.1:3000';
const CODE = process.env.CODE;
const OUT = '/tmp/claude-0/s/203557442531/scratchpad/e2e';
const results = [];
const check = (name, pass, extra='') => { results.push([pass, name, extra]); console.log(`${pass?'PASS':'FAIL'}  ${name}${extra?' — '+extra:''}`); };

const browser = await chromium.launch({ args: ['--no-sandbox'] });

// ---------- 1. 控制台登入 ----------
const admin = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-TW' });
const ap = await admin.newPage();
await ap.goto(BASE + '/admin');
await ap.waitForSelector('#pw');
await ap.fill('#pw', 'wrong-password');
await ap.click('button[type=submit]');
await ap.waitForTimeout(1200);
check('錯誤密碼被拒絕', (await ap.locator('.note-bad').count()) > 0, await ap.locator('.note-bad').first().innerText().catch(()=>'')); 
await ap.fill('#pw', 'dev1234');
await ap.click('button[type=submit]');
await ap.waitForSelector('nav.top', { timeout: 10000 });
check('控制台登入成功', true);
await ap.waitForSelector('text=考試控制');
await ap.screenshot({ path: OUT + '/01-admin-dashboard.png', fullPage: true });

const paperPoints = await ap.locator('.grid3 .big-num').nth(2).innerText();
check('試卷滿分顯示 100', paperPoints.trim() === '100', '實際: ' + paperPoints);

// ---------- 2. 考生在未開始時進入等待室 ----------
const s1 = await browser.newContext({ viewport: { width: 1100, height: 850 }, locale: 'zh-TW' });
const p1 = await s1.newPage();
await p1.goto(`${BASE}/e/${CODE}`);
await p1.waitForFunction(() => document.querySelectorAll('#sid option').length > 1);
const sids = await p1.$$eval('#sid option', os => os.filter(o=>o.value).map(o=>o.value));
await p1.selectOption('#sid', sids[0]);
await p1.fill('#ac', '9999');
await p1.click('button[type=submit]');
await p1.waitForTimeout(1200);
check('錯誤入場碼被拒絕', (await p1.locator('.note-bad').count()) > 0, await p1.locator('.note-bad').first().innerText().catch(()=>''));
await p1.fill('#ac', '1000');
await p1.click('button[type=submit]');
await p1.waitForSelector('text=請等待老師開始考試', { timeout: 10000 });
check('未開始 → 進入等待室', true);
await p1.screenshot({ path: OUT + '/02-student-waiting.png', fullPage: true });

// ---------- 3. 老師按開始 ----------
ap.on('dialog', d => d.accept());
await ap.click('text=開始考試');
await ap.waitForSelector('text=進行中', { timeout: 10000 });
check('老師按下開始 → 狀態變進行中', true);

// ---------- 4. 等待室自動進入考卷 ----------
let paperJson = null;
p1.on('response', async r => {
  if (r.url().includes('/api/attempt/paper') && paperJson === null) {
    try { paperJson = await r.json(); } catch {}
  }
});
await p1.waitForURL(`**/e/${CODE}/exam`, { timeout: 20000 });
await p1.waitForSelector('text=我已了解，開始作答', { timeout: 15000 });
check('等待室自動帶入考卷', true);
await p1.screenshot({ path: OUT + '/03-student-rules.png', fullPage: true });

// ---------- 5. 驗證 API 不洩漏答案 ----------
await p1.waitForTimeout(500);
const raw = JSON.stringify(paperJson ?? {});
check('考生 API 不含 correct_option', !raw.includes('correct_option'));
check('考生 API 不含 keyword_groups', !raw.includes('keyword_groups'));
check('考生 API 不含任何 score 欄位', !/"[a-z_]*score"/.test(raw), raw.match(/"[a-z_]*score"/g)?.join(',') ?? '');
const qs = paperJson?.questions ?? [];
check('抽到 22 選擇 + 2 問答 = 24 題',
  qs.length === 24 && qs.filter(q=>q.kind==='mcq').length === 22 && qs.filter(q=>q.kind==='essay').length === 2,
  `實際 ${qs.length} 題`);

// ---------- 6. 作答 ----------
await p1.click('text=我已了解，開始作答');
await p1.waitForSelector('.exam-bar', { timeout: 10000 });
const clock = await p1.locator('.clock').innerText();
check('倒數計時從 40 分鐘附近開始', /^(39|40):/.test(clock.trim()), '時鐘: ' + clock);

// 選擇題：全部選「正確」那個選項（文字含「正確」）
const mcqCards = p1.locator('.q').filter({ has: p1.locator('input[type=radio]') });
const nMcq = await mcqCards.count();
for (let i = 0; i < nMcq; i++) {
  const card = mcqCards.nth(i);
  const correct = card.locator('.opt', { hasText: '（正確）' }).first();
  await correct.click();
}
// 問答題：第一題寫滿關鍵字、第二題只寫一半
const essayCards = p1.locator('.q').filter({ has: p1.locator('textarea') });
const nEssay = await essayCards.count();
check('畫面上有 22 選擇 + 2 問答', nMcq === 22 && nEssay === 2, `mcq=${nMcq} essay=${nEssay}`);
const essayTexts = [
  '每日檢查雙腳，用溫水清洗，水溫37度，趾甲不可自行修剪；每2小時翻身一次，保持皮膚清潔乾燥，補充蛋白質營養；三讀五對，對床號對姓名；洗手，無菌區腰部以上，潮濕即污染；拉起床欄，穿止滑鞋，開夜燈。',
  '只寫一點：洗手',
];
for (let i = 0; i < nEssay; i++) {
  await essayCards.nth(i).locator('textarea').fill(essayTexts[i] ?? '洗手');
}
await p1.waitForTimeout(2200); // 等自動存檔
const saveTxt = await p1.locator('.exam-bar .small').first().innerText();
check('自動儲存有運作', /已自動儲存|儲存中/.test(saveTxt), saveTxt);
await p1.screenshot({ path: OUT + '/04-student-answering.png', fullPage: true });

// ---------- 7. 老師即時監看 ----------
await ap.goto(BASE + '/admin/monitor');
await ap.waitForSelector('text=即時監看');
await ap.waitForTimeout(1000);
const row1 = ap.locator('tbody tr', { hasText: 'B110001' }).first();
const prog = await row1.innerText();
check('監看頁顯示該考生作答中與進度', /作答中/.test(prog) && /24/.test(prog), prog.replace(/\s+/g,' ').slice(0,90));
await ap.screenshot({ path: OUT + '/05-admin-monitor.png', fullPage: true });

// ---------- 8. 交卷 ----------
await p1.click('text=我要交卷');
await p1.waitForSelector('text=確定要交卷嗎');
await p1.screenshot({ path: OUT + '/06-student-confirm.png', fullPage: true });
await p1.click('text=確定交卷');
await p1.waitForURL(`**/e/${CODE}/done`, { timeout: 15000 });
await p1.waitForSelector('text=已完成交卷');
const doneText = await p1.locator('body').innerText();
check('結束畫面不顯示分數', !/\d+\s*分/.test(doneText) && !/分數/.test(doneText.replace('本系統不顯示分數','')), doneText.replace(/\s+/g,' ').slice(0,120));
await p1.screenshot({ path: OUT + '/07-student-done.png', fullPage: true });

// ---------- 9. 交卷後不能重考 ----------
await p1.goto(`${BASE}/e/${CODE}`);
await p1.waitForFunction(() => document.querySelectorAll('#sid option').length > 1);
const opt1Disabled = await p1.locator(`#sid option[value="${sids[0]}"]`).isDisabled();
check('已作答的學生在下拉選單被鎖住', opt1Disabled);
const reenter = await p1.evaluate(async (arg) => {
  const r = await fetch(`/api/exam/${arg.code}/enter`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({studentId: Number(arg.sid), accessCode:'1000'})});
  return { status: r.status, body: await r.json() };
}, { code: CODE, sid: sids[0] });
check('直接打 API 重新進場被擋', reenter.status === 403, JSON.stringify(reenter.body));

// ---------- 10. 第二位考生：未作答就被老師結束考試 ----------
const s2 = await browser.newContext({ locale: 'zh-TW' });
const p2 = await s2.newPage();
await p2.goto(`${BASE}/e/${CODE}`);
await p2.waitForFunction(() => document.querySelectorAll('#sid option').length > 1);
await p2.selectOption('#sid', sids[1]);
await p2.fill('#ac', '1111');
await p2.click('button[type=submit]');
await p2.waitForURL(`**/e/${CODE}/exam`, { timeout: 15000 });
await p2.click('text=我已了解，開始作答');
await p2.waitForSelector('.exam-bar');
const mcq2 = p2.locator('.q').filter({ has: p2.locator('input[type=radio]') });
for (let i = 0; i < 5; i++) await mcq2.nth(i).locator('.opt', { hasText: '（正確）' }).first().click();
await p2.waitForTimeout(2000);
check('第二位考生可同時作答', true);

// ---------- 11. 老師結束考試 → 強制收卷 ----------
await ap.goto(BASE + '/admin');
await ap.waitForSelector('text=結束考試');
await ap.click('text=結束考試');
await ap.waitForSelector('text=已結束', { timeout: 10000 });
check('老師結束考試', true);
await p2.waitForURL(`**/e/${CODE}/done`, { timeout: 45000 }).catch(()=>{});
check('進行中的考生被強制導向結束畫面', p2.url().includes('/done'), p2.url());

// ---------- 12. 成績 ----------
await ap.goto(BASE + '/admin/results');
await ap.waitForSelector('text=滿分');
await ap.waitForTimeout(1200);
const resTable = await ap.locator('table').first().innerText();
check('成績表出現兩位考生', /B110001/.test(resTable) && /B110002/.test(resTable));
const r1 = await ap.locator('tbody tr', { hasText: 'B110001' }).first().innerText();
// 22 選擇全對 = 88；問答第1題 6 分、第2題 0 分（只寫洗手，第2題關鍵字可能命中也可能不命中）
check('第一位考生選擇題 88 分', /\b88\b/.test(r1), r1.replace(/\s+/g,' ').slice(0,100));
await ap.screenshot({ path: OUT + '/08-admin-results.png', fullPage: true });

// 逐題檢視
await ap.locator('tbody tr', { hasText: 'B110001' }).first().locator('text=逐題檢視').click();
await ap.waitForSelector('text=逐題明細', { timeout: 10000 });
await ap.waitForTimeout(800);
const detailText = await ap.locator('body').innerText();
check('明細顯示關鍵字命中', /命中/.test(detailText));
check('明細顯示正解標記', /正解/.test(detailText));
await ap.screenshot({ path: OUT + '/09-admin-detail.png', fullPage: true });

// 人工改分
const manual = ap.locator('input[placeholder^="自動"]').first();
await manual.fill('3');
await manual.blur();
await ap.waitForTimeout(1500);
const afterManual = await ap.locator('tbody tr', { hasText: 'B110001' }).first().innerText();
check('人工改分後總分重算', /人工/.test(afterManual), afterManual.replace(/\s+/g,' ').slice(0,100));

// ---------- 13. CSV 匯出 ----------
const csv = await ap.evaluate(async () => {
  const r = await fetch('/api/admin/results/export');
  return { status: r.status, text: (await r.text()).slice(0, 220) };
});
check('CSV 匯出成功且含中文表頭', csv.status === 200 && csv.text.includes('學號') && csv.text.includes('總分'), csv.text.split('\r\n')[0]);

// ---------- 14. 未登入不能讀控制台 API ----------
const anon = await browser.newContext();
const pa = await anon.newPage();
await pa.goto(BASE);
const unauth = await pa.evaluate(async () => {
  const out = {};
  for (const u of ['/api/admin/results','/api/admin/questions','/api/admin/students','/api/admin/monitor','/api/admin/results/export']) {
    const r = await fetch(u); out[u] = r.status;
  }
  return out;
});
check('所有控制台 API 未登入回 401', Object.values(unauth).every(s => s === 401), JSON.stringify(unauth));
const qrHtml = await pa.evaluate(async () => (await (await fetch('/admin/qr')).text()));
check('未登入讀 /admin/qr 不會洩漏入場碼', !/入場碼\s*<\/div>/.test(qrHtml) && !qrHtml.includes('1111'));

// ---------- 15. QR 頁 ----------
await ap.goto(BASE + '/admin/qr');
await ap.waitForSelector('svg', { timeout: 10000 });
check('QR code 產生成功', (await ap.locator('svg').count()) > 0);
await ap.screenshot({ path: OUT + '/10-admin-qr.png', fullPage: true });

// ---------- 16. 題庫頁 ----------
await ap.goto(BASE + '/admin/questions');
await ap.waitForSelector('text=用範例試跑一次');
await ap.click('text=用範例試跑一次');
await ap.waitForSelector('text=確認解析結果', { timeout: 15000 });
const prev = await ap.locator('body').innerText();
check('範例題目解析預覽成功（3 選擇 + 2 問答）', /選擇 3/.test(prev) && /問答 2/.test(prev), prev.match(/共 \d+ 題：選擇 \d+、問答 \d+/)?.[0] ?? '');
await ap.screenshot({ path: OUT + '/11-admin-questions-preview.png', fullPage: true });

// ---------- 收尾 ----------
const consoleErrors = [];
for (const [pass, name, extra] of results) if (!pass) consoleErrors.push(name);
console.log('\n================================');
console.log(`通過 ${results.filter(r=>r[0]).length} / ${results.length}`);
if (consoleErrors.length) console.log('失敗項目:\n - ' + consoleErrors.join('\n - '));
await browser.close();
process.exit(consoleErrors.length ? 1 : 0);
