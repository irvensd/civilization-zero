import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

// Run against a production build with the fixtures from npm run stress -- --fixtures.
const [file='dist/Civilization-Zero-Atlas.html',dir='.']=process.argv.slice(2);
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  for(const population of [100,512,1024]) {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(60000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.updates=[];
      window.loaded=false;
      window.Worker=class extends Worker {
        constructor(...args) {
          super(...args);
          this.addEventListener('message',({data})=>{
            if(data.type==='error') throw Error(data.message);
            if(data.type!=='snapshot') return;
            if(this.command==='load') window.loaded=true;
            if(this.command==='advance') window.updates.push({
              tick:data.summary.tick,elapsed:performance.now()-this.start
            });
          });
        }
        postMessage(message,...options) {
          this.command=message.command;
          this.start=performance.now();
          super.postMessage(message,...options);
        }
      };
    });
    await page.goto(pathToFileURL(resolve(file)).href);
    const ready=()=>page.waitForSelector('#play:enabled');
    await ready();
    await page.click('[data-open=worlds]');
    await page.setInputFiles('#import-file',resolve(dir,'stress-'+population+'.cz0.json'));
    await page.waitForFunction(()=>window.loaded);
    await ready();
    assert.equal(await page.textContent('#living'),String(population));
    await page.click('[data-speed="8"]');
    await page.waitForTimeout(3000);
    let tick=100;
    for(const view of ['world','street']) {
      if(view==='street') {
        await page.click('[data-region=Koru]');
        await page.waitForTimeout(900);
        await page.click('#zoom-in');
        await page.waitForTimeout(900);
      }
      await page.click('#play');
      await page.waitForTimeout(5000);
      await page.click('#play');
      await ready();
      const updates=await page.evaluate(()=>window.updates.splice(0));
      assert.ok(updates.length,'Playback stalled');
      for(const update of updates) assert.equal(update.tick,++tick);
      const times=updates.map(u=>u.elapsed).sort((a,b)=>a-b);
      console.log(JSON.stringify({population,view,updates:updates.length,
        medianReplyMs:Math.round(times[Math.floor(times.length/2)]),
        p95ReplyMs:Math.round(times[Math.ceil(times.length*.95)-1])}));
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally {
  await browser.close();
}
