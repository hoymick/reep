import {chromium} from "playwright";
import {mkdir,readFile} from "node:fs/promises";
const scenes=JSON.parse(await readFile("scenes.json","utf8"));
await mkdir("public",{recursive:true});
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
 const targets=[".hero","#agentic-address","#holdings-helper-downloads","#agentic-holdings","#chat-form","#send-form","#send-review","#chat-panel","#chain-amount","#chain-id","#msg-start","#msg-auth","#msg-auth","[data-view] .section-heading","#defi .section-heading","#bridge-panel","#chain-id","#watch-address"];
 for(const [i,[route]] of scenes.entries()){
  await page.goto("http://127.0.0.1:8913/#"+route,{waitUntil:"domcontentloaded"});
  await page.locator("[data-view]:not([hidden])").first().waitFor({timeout:15000});
  await page.evaluate(async()=>{await document.fonts.ready});
  const target=page.locator(targets[i]).first();
  const hasTarget=await target.isVisible().catch(()=>false);
  if(hasTarget){
   await target.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
   await target.evaluate(el=>{el.style.outline="4px solid #b7ff36";el.style.outlineOffset="5px"});
  }
  await page.screenshot({path:"public/screen-"+i+".png",animations:"disabled",timeout:15000});
  await page.evaluate(()=>scrollTo(0,0));
  await page.screenshot({path:"public/wide-"+i+".png",animations:"disabled",timeout:15000});
 }
}finally{await browser.close()}
