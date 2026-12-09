import pw from 'playwright';
const { chromium } = pw;
import postgres from 'postgres';
const BASE='http://127.0.0.1:3000', CODE=process.env.CODE, OUT='/tmp/claude-0/s/203557442531/scratchpad/e2e';
const sql = postgres('postgres://postgres@127.0.0.1:5433/nurse_exam', { ssl:false, max:2 });
const results=[]; const check=(n,p,e='')=>{results.push([p,n,e]);console.log(`${p?'PASS':'FAIL'}  ${n}${e?' — '+e:''}`);};

const b = await chromium.launch({ args:['--no-sandbox'] });

async function enter(page, idx, codeStr) {
  await page.goto(`${BASE}/e/${CODE}`);
  await page.waitForFunction(() => document.querySelectorAll('#sid option').length > 1);
  const sids = await page.$$eval('#sid option', os => os.filter(o=>o.value && !o.disabled).map(o=>o.value));
  await page.selectOption('#sid', sids[idx]);
  await page.fill('#ac', codeStr);
  await page.click('button[type=submit]');
  return sids[idx];
}

// ====== A. 逾時自動交卷 ======
await sql`UPDATE exams SET status='draft', started_at=NULL, ended_at=NULL, duration_minutes=1`;
await sql`TRUNCATE answers, events, attempts RESTART IDENTITY CASCADE`;
const admin = await b.newContext({locale:'zh-TW'}); const ap = await admin.newPage();
ap.on('dialog', d=>d.accept());
await ap.goto(BASE+'/admin'); await ap.waitForSelector('#pw');
await ap.fill('#pw','dev1234'); await ap.click('button[type=submit]');
await ap.waitForSelector('text=開始考試',{timeout:15000});
await ap.click('text=開始考試'); await ap.waitForSelector('text=進行中',{timeout:10000});

const c1 = await b.newContext({locale:'zh-TW'}); const p1 = await c1.newPage();
await enter(p1, 0, '1000');
await p1.waitForURL(`**/e/${CODE}/exam`,{timeout:15000});
await p1.click('text=我已了解，開始作答');
await p1.waitForSelector('.exam-bar');
const mcq = p1.locator('.q').filter({ has: p1.locator('input[type=radio]') });
for (let i=0;i<3;i++) await mcq.nth(i).locator('.opt',{hasText:'（正確）'}).first().click();
await p1.waitForTimeout(2000);
const clk = await p1.locator('.clock').innerText();
check('1 分鐘考試倒數正確', /^00:5\d$/.test(clk.trim()), clk);
console.log('   等待逾時（約 60 秒）…');
await p1.waitForURL(`**/e/${CODE}/done`, { timeout: 90000 }).catch(()=>{});
check('時間到自動交卷並導向結束畫面', p1.url().includes('/done'), p1.url());
const [a1] = await sql`SELECT status, total_score, mcq_score FROM attempts ORDER BY id DESC LIMIT 1`;
check('逾時交卷狀態記為 auto_submitted', a1?.status==='auto_submitted', a1?.status);
check('逾時仍完成自動計分（3 題 ×4 = 12）', Number(a1?.mcq_score)===12, `mcq=${a1?.mcq_score} total=${a1?.total_score}`);

// 逾時後再存答案應被拒
const late = await p1.evaluate(async () => {
  const r = await fetch('/api/attempt/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({items:[{questionId:1,choice:'A'}]})});
  return { status:r.status, body: await r.json() };
});
check('逾時後送出答案不會被接受', late.body?.phase==='done' || late.status!==200 || late.body?.saved===0, JSON.stringify(late.body));

// ====== B. 防作弊事件與違規計數 ======
await sql`UPDATE exams SET status='draft', started_at=NULL, ended_at=NULL, duration_minutes=40, max_violations=3`;
await sql`TRUNCATE answers, events, attempts RESTART IDENTITY CASCADE`;
await ap.goto(BASE+'/admin'); await ap.waitForSelector('text=開始考試',{timeout:15000});
await ap.click('text=開始考試'); await ap.waitForSelector('text=進行中',{timeout:10000});

const c2 = await b.newContext({locale:'zh-TW'}); const p2 = await c2.newPage();
await enter(p2, 0, '1000');
await p2.waitForURL(`**/e/${CODE}/exam`,{timeout:15000});
await p2.click('text=我已了解，開始作答');
await p2.waitForSelector('.exam-bar');

// 模擬切換視窗（真實事件：visibilitychange）
for (let i=0;i<2;i++) {
  await p2.evaluate(() => { Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true}); document.dispatchEvent(new Event('visibilitychange')); });
  await p2.waitForTimeout(3000);
}
const vtext = await p2.locator('.exam-bar').innerText();
check('離開畫面次數顯示在考生畫面', /離開畫面\s*2\s*次/.test(vtext.replace(/\s+/g,' ')), vtext.replace(/\s+/g,' '));
const evs = await sql`SELECT kind, count(*)::int AS n FROM events GROUP BY kind`;
check('伺服器已記錄 hidden 事件', evs.some(e=>e.kind==='hidden' && e.n>=2), JSON.stringify(evs));
const [av] = await sql`SELECT violation_count FROM attempts ORDER BY id DESC LIMIT 1`;
check('violation_count 累加正確（去重後 2 次）', av?.violation_count===2, String(av?.violation_count));

// 監看頁看得到
await ap.goto(BASE+'/admin/monitor'); await ap.waitForSelector('text=即時監看'); await ap.waitForTimeout(1200);
const mon = await ap.locator('tbody').first().innerText();
check('監看頁顯示違規次數', /2 次/.test(mon), mon.replace(/\s+/g,' ').slice(0,120));
await ap.screenshot({path:OUT+'/s4-monitor-violation.png', fullPage:true});

// 第 3 次 → 達上限自動交卷
await p2.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
await p2.waitForURL(`**/e/${CODE}/done`, { timeout: 20000 }).catch(()=>{});
check('達違規上限自動交卷', p2.url().includes('/done'), p2.url());

// ====== C. 中途斷線可續考 + 舊裝置被鎖 ======
await sql`UPDATE exams SET status='draft', started_at=NULL, ended_at=NULL, max_violations=0`;
await sql`TRUNCATE answers, events, attempts RESTART IDENTITY CASCADE`;
await ap.goto(BASE+'/admin'); await ap.waitForSelector('text=開始考試',{timeout:15000});
await ap.click('text=開始考試'); await ap.waitForSelector('text=進行中',{timeout:10000});

const cA = await b.newContext({locale:'zh-TW'}); const pA = await cA.newPage();
await enter(pA, 0, '1000'); await pA.waitForURL(`**/e/${CODE}/exam`,{timeout:15000});
await pA.click('text=我已了解，開始作答'); await pA.waitForSelector('.exam-bar');
const mcqA = pA.locator('.q').filter({ has: pA.locator('input[type=radio]') });
for (let i=0;i<4;i++) await mcqA.nth(i).locator('.opt',{hasText:'（正確）'}).first().click();
await pA.waitForTimeout(2200);

// 模擬瀏覽器當掉：全新 context 用同一學號重新進場
const cB = await b.newContext({locale:'zh-TW'}); const pB = await cB.newPage();
await pB.goto(`${BASE}/e/${CODE}`);
await pB.waitForFunction(() => document.querySelectorAll('#sid option').length > 1);
const optInfo = await pB.$$eval('#sid option', os => os.filter(o=>o.value).map(o=>({v:o.value,t:o.textContent,d:o.disabled})));
check('作答中的學生仍可被選取（可續考）', optInfo[0].d === false && /作答中/.test(optInfo[0].t), JSON.stringify(optInfo[0]));
await pB.selectOption('#sid', optInfo[0].v);
await pB.fill('#ac','1000');
await pB.click('button[type=submit]');
await pB.waitForURL(`**/e/${CODE}/exam`,{timeout:15000});
await pB.click('text=我已了解，開始作答');
await pB.waitForSelector('.exam-bar',{timeout:15000});
await pB.waitForTimeout(800);
const answeredB = await pB.locator('.exam-bar .small').first().innerText();
check('續考時先前答案都還在', /已作答 4 \//.test(answeredB), answeredB.replace(/\s+/g,' '));
const checkedB = await pB.locator('input[type=radio]:checked').count();
check('續考時已選的選項正確還原', checkedB === 4, `勾選數 ${checkedB}`);

// 舊裝置應被擋
const aRes = await pA.evaluate(async () => {
  const r = await fetch('/api/attempt/paper'); return { status:r.status, body: await r.json() };
});
check('同一學號換裝置後，舊裝置被擋', aRes.status===409, JSON.stringify(aRes.body).slice(0,90));

// ====== D. 不同考生拿到不同題目 ======
await sql`UPDATE exams SET status='draft', started_at=NULL, ended_at=NULL`;
await sql`TRUNCATE answers, events, attempts RESTART IDENTITY CASCADE`;
await ap.goto(BASE+'/admin'); await ap.waitForSelector('text=開始考試',{timeout:15000});
await ap.click('text=開始考試'); await ap.waitForSelector('text=進行中',{timeout:10000});
const codes=['1000','1111','1222','1333','1444'];
for (let i=0;i<5;i++){
  const ctx = await b.newContext({locale:'zh-TW'}); const pg = await ctx.newPage();
  await enter(pg, i, codes[i]); await pg.waitForURL(`**/e/${CODE}/exam`,{timeout:15000});
  await ctx.close();
}
const papers = await sql`SELECT question_ids FROM attempts ORDER BY id`;
const sets = papers.map(r => JSON.stringify(r.question_ids));
check('5 位考生都抽到 24 題', papers.every(r=>r.question_ids.length===24), papers.map(r=>r.question_ids.length).join(','));
check('5 位考生的題目組合都不同', new Set(sets).size===5, `不同組合數 ${new Set(sets).size}`);
const asSets = papers.map(r=>new Set(r.question_ids));
let overlapMin=99;
for(let i=0;i<asSets.length;i++) for(let j=i+1;j<asSets.length;j++){
  const ov=[...asSets[i]].filter(x=>asSets[j].has(x)).length; overlapMin=Math.min(overlapMin,ov);
}
check('兩兩之間題目有差異（非完全相同）', overlapMin<24, `最少重疊 ${overlapMin}/24 題`);

console.log('\n================================');
const fails = results.filter(r=>!r[0]);
console.log(`通過 ${results.length-fails.length} / ${results.length}`);
if (fails.length) console.log('失敗:\n - '+fails.map(f=>f[1]).join('\n - '));
await sql`UPDATE exams SET status='draft', started_at=NULL, ended_at=NULL, duration_minutes=40, max_violations=0`;
await sql.end(); await b.close();
process.exit(fails.length?1:0);
