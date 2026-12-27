// Called by test-back.sh. Run the exact JavaScript dispatch requested by the
// production Activity. Android's key routing, IME and frame timing require a device.
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');

async function main(){
  const [cp,index]=process.argv.slice(2);
  const browser=await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
  const java=spawn('java',['-cp',cp,'com.codexmobile.terminalapp.BackHarness','--page'],
    {stdio:['pipe','pipe','inherit']});
  const lines=createInterface({input:java.stdout})[Symbol.asyncIterator]();
  const done=new Promise((resolve,reject)=>{
    java.on('error',reject);
    java.on('close',resolve);
  });
  async function command(text){
    java.stdin.write(text+'\n');
    const line=await lines.next();
    assert(!line.done,'JVM closed early');
    return line.value;
  }
  try {
    const page=await browser.newPage({viewport:{width:412,height:895},hasTouch:true,isMobile:true,
      reducedMotion:'no-preference',locale:'zh-CN'});
    page.setDefaultTimeout(7000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route(/^https?:/i,r=>{errors.push(r.request().url());return r.abort();});
    await page.addInitScript(()=>{window.QaChrome={insets:()=>'[0,81,0,48]',night:()=>false,firstUse:()=>false,style:()=>{}};});
    await page.goto(pathToFileURL(index).href);
    await page.waitForFunction(()=>window.__cmReady && ACP.phase==='ready');
    const tap=s=>page.locator(s).first().tap();
    const settled=(id='')=>page.waitForFunction(id=>panel===id && !panelExit && !panelBackPending &&
      !$('#scrim').getAnimations().length && (!id || !document.getElementById(id).getAnimations().length),id);
    const press=async(expected,label)=>{
      const script=await command('press');
      assert.equal(script,'window.onSystemBack()');
      const result=await page.evaluate(script);
      assert.equal(result,expected);
      const exits=await command(JSON.stringify(result));
      assert.equal(exits,expected?'0':'1');
      console.log('PASS ',label);
    };
    assert.equal(await page.evaluate(()=>appInfo.nativeBack),true);
    const draft='一条未发送的本地草稿';
    await page.fill('#inp',draft);
    for(let i=1;i<=3;i++){
      await tap('#btnDrawer');await settled('drawer');
      assert.equal(await page.evaluate(()=>history.state?.codexPanel===true),false);
      await press(true,'第 '+i+' 次返回只收起会话记录');
      await settled();assert.equal(await page.inputValue('#inp'),draft);
    }
    await tap('#btnDrawer');await settled('drawer');await tap('#btnFolders');await settled('work');
    await press(true,'从文件夹返回会话记录');await settled('drawer');
    await tap('#sessionSearch');await page.fill('#sessionSearch','草稿');
    await press(true,'搜索框有焦点时关闭面板');await settled();
    await tap('#btnModel');await settled('modelPicker');await press(true,'收起模型面板');await settled();
    await tap('#btnDrawer');await press(true,'打开途中返回');await settled();
    await page.fill('#inp','/');await press(true,'收起指令提示');
    assert.equal(await page.inputValue('#inp'),'/');await page.fill('#inp',draft);
    await press(false,'仅在主页调用系统默认处理');
    assert.equal(await page.inputValue('#inp'),draft);
    assert.deepEqual(errors,[]);
    console.log('PASS  无外部请求、页面异常或草稿丢失');
  } finally {
    java.stdin.end();
    await browser.close();
    assert.equal(await done,0);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
