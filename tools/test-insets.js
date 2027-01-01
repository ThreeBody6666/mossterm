#!/usr/bin/env node
// Offline page tests. Android supplies the real window metrics on a device.
// Chromium gets controlled physical pixels here, not a painted system-bar mock.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {execFileSync}=require('node:child_process');
const home=pathToFileURL(path.resolve(process.env.WEB_ASSETS||path.join(__dirname,'../src/www'),'index.html')).href;
const engines=fs.readFileSync(path.join(__dirname,'test-engines.js'),'utf8');
const fixture='('+engines.slice(engines.indexOf('function install()'),engines.indexOf('async function main()'))+')();';
const cases=[
  ['gesture',412,914,2.625,[0,136,0,63]],
  ['buttons',390,844,3,[0,120,0,144]],
  ['small',320,568,2,[0,73,0,48]],
  ['keyboard',360,352,3,[0,105,0,0]],
  ['landscape',844,390,3,[132,72,72,63]],
  ['side-nav',720,360,2,[0,48,96,0]],
  ['wide-ime',690,312,2,[68,48,0,0]],
  ['tablet',820,1024,2,[0,64,0,96]],
  ['no-bars',390,844,2,[0,0,0,0]],
];
const sample=`
from PIL import Image
import sys,io,json
im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGB')
w,h=im.size
x=int(w*.4)
rows=sorted(set([0,1,int(h*.03),int(h*.075),h//2,int(h*.925),int(h*.97),h-2,h-1]))
print(json.dumps(dict(size=[w,h],left=[im.getpixel((x,y)) for y in [0,1,h-2,h-1]],
                      right=[im.getpixel((w-1,y)) for y in rows])))
`;
const shots=process.env.SCREENSHOTS;
if(shots)fs.mkdirSync(shots,{recursive:true});
let count=0;
async function test(browser,[name,width,height,dpr,raw]){
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr,isMobile:true,
    hasTouch:true,locale:'zh-CN',reducedMotion:'reduce',colorScheme:'light'});
  const check=(condition,title,detail)=>{assert.ok(condition,name+' '+title+' '+JSON.stringify(detail));console.log('PASS ',name,title);count++;};
  const events=[];
  page.setDefaultTimeout(6500);
  page.on('pageerror',e=>events.push(e.message));
  await page.route(/^https?:/i,r=>{events.push(r.request().url());return r.abort();});
  const snap=async (title,required=false)=>{
    if(!required&&!shots)return;
    return await page.screenshot(shots?{path:path.join(shots,'v95-edges-'+name+'-'+title+'.png')}:{});
  };
  const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const click=async id=>{await page.locator('#'+id).first().tap();await frame();};
  const close=async ()=>{await page.evaluate(()=>closePanel());await frame();};
  const edges=raw.map(n=>Math.ceil(n/dpr));
  const [left,top,right,bottom]=edges;
  const safe=async (ids,title)=>{
    const failures=await page.evaluate(({ids,edges})=>{
      const [l,t,r,b]=edges,failed=[];
      for(const selector of ids.split(' ')){
        const node=document.querySelector(selector),a=node?.getBoundingClientRect();
        if(!a || !a.width || !a.height || a.top<t-1 || a.left<l-1 || a.bottom>innerHeight-b+1 || a.right>innerWidth-r+1)
          failed.push([selector,a?.toJSON()]);
      }
      return failed;
    },{ids,edges});
    check(!failures.length,title,failures);
  };
  const bounds=async s=>page.locator(s).first().boundingBox();
  const grounded=async (id,full)=>{
    const box=await bounds('#'+id);
    if(full)check(box && box.y===0 && box.height===height,id+' 背景纵向抵边',box);
    else check(box && box.y>=top-1 && (width>=760 ? box.y+box.height<=height-bottom+1 :
      Math.abs(box.height+box.y-height)<1),id+' 面板避让顶部且底边正确',box);
  };
  try{
    await page.addInitScript({content:fixture+'Codex.windowInsets=()=>JSON.stringify('+JSON.stringify(raw)+');'+
      'const fixtureInfo=Codex.info; Codex.info=()=>JSON.stringify({...JSON.parse(fixtureInfo()),nativeBack:true});'});
    await page.goto(home);await page.waitForFunction(()=>window.__cmReady && ACP.phase==='ready');await frame();
    const dims=await page.evaluate(()=>['left','top','right','bottom'].map(side=>
      getComputedStyle(document.documentElement).getPropertyValue('--edge-'+side).trim()));
    check(dims.every((v,i)=>v===edges[i]+'px'),'按显示密度转换一次物理像素',dims);
    const anchored=await page.evaluate(()=>[$('#btnDrawer').getBoundingClientRect().top,
      innerHeight-$('#composer').getBoundingClientRect().bottom]);
    check(anchored[0]>=top-1 && anchored[0]<=top+12 && anchored[1]>=bottom-1 && anchored[1]<=bottom+18,
      '首页上下只预留一份安全距离',anchored);
    await safe('#btnDrawer #btnEngine #btnNew #btnModel #btnSend #inp','主页控件未贴进状态栏或导航条');
    await snap('home');
    await page.fill('#inp','整理周末出行清单');
    await click('btnDrawer');
    const hit=await page.evaluate(()=>{
      const edgeHit=x=>[0,innerHeight-1].map(y=>document.elementFromPoint(x,y)?.closest('#drawer,#scrim')?.id);
      const box=$('#drawer').getBoundingClientRect();
      return [box.left,box.top,box.bottom,box.width,...edgeHit(1),...edgeHit(innerWidth-1)];
    });
    check(hit[0]===0 && hit[1]===0 && hit[2]===height && Math.abs(hit[3]-Math.min(.89*width,width>=568&&height<=440?900:370))<1 &&
      hit.slice(4).join(' ')==='drawer drawer scrim scrim','侧栏和右侧遮罩在首末行分别独立命中',hit);
    await safe('#btnCloseDrawer #btnNew2 #sessionSearch #sessionTabs #btnFolders #btnBatch #sessionList',
      '会话标题、搜索、分类和列表在可用区域内');
    if(height>360 || width>=568)await safe('#btnAbout #btnFiles','会话底部操作不碰手势区');
    for(const [mode,paper,shade] of [['light',[252,253,251],[169,177,174]],['dark',[18,24,22],[15,26,23]]]){
      await page.evaluate(m=>applyTheme(m),mode);await frame();
      const png=await snap('history-'+mode,true);
      const pixels=JSON.parse(execFileSync('python3',['-c',sample],{input:png,encoding:'utf8'}));
      const near=(c,ref,tol)=>c.every((n,i)=>Math.abs(n-ref[i])<=tol);
      check(pixels.left.every(c=>near(c,paper,1)) && pixels.right.every(c=>near(c,shade,3)),
        mode+' 实际截图左侧面板与右侧遮罩各自贯通上下',pixels);
    }
    await page.touchscreen.tap(width-6,Math.round(height/2));await frame();
    check(await page.evaluate(()=>!panel && $('#drawer').hidden && $('#inp').value==='整理周末出行清单'),'遮罩收起侧栏后原草稿保留');
    await page.evaluate(()=>applyTheme('light'));
    await click('btnModel');
    await safe('#effortTrack #effortRange #effortModel','思考强度悬浮在安全区内');
    await snap('effort');
    await click('effortModel');await grounded('modelPicker',false);
    await safe('#pickerBack #modelClose #modelQuery #modelList','模型返回、关闭、搜索和选项都在安全区');
    await snap('models');await close();
    await click('btnEngine');await grounded('enginePicker',false);
    await safe('#engineClose','引擎选择关闭按钮可见');
    await page.locator('#enginePrefs').scrollIntoViewIfNeeded();await safe('#enginePrefs','滚至引擎选择底部仍可点按');await close();
    await click('btnState');await grounded('sheet',false);
    await safe('#btnSheetDone','会话设置标题按钮避让状态栏');
    await page.locator('#settingsMore').scrollIntoViewIfNeeded();await safe('#settingsMore','设置末项在手势线以上');
    await snap('settings');await close();
    const full=width<760 || height<=440;
    await click('btnTerm');await grounded('termwrap',full);
    await safe('#btnTermClose #tinp #termRun','终端顶部和命令行都可用');
    await snap('term');await close();
    await click('btnTools');await grounded('work',full);await safe('#workClose #workBody','工作台内容区避让系统栏');
    await snap('tools');await close();
    await page.evaluate(()=>files.open());await frame();
    await grounded('files',full);await safe('#fileClose #fileSearch #fileList #fileAttach','工作区列表与文件操作可用');
    await snap('files');await close();
    await page.evaluate(()=>{
      state.busy=true;
      Codex.acpPermission=()=>{};
      requestApproval({requestId:'case',title:'仅供离线测试',command:'long '.repeat(80)});
    });
    await safe('#permission #approvalHeading #btnDeny #btnApprove','权限弹窗与两项选择在安全区域内');
    await snap('dialog');
    await page.evaluate(()=>{answerApproval(false);state.busy=false;});
    if(name==='wide-ime'){
      await page.fill('#inp','/');await safe('#commandList','横屏指令建议避开摄像孔和键盘');
    }
    if(name==='gesture'){
      await click('btnDrawer');await click('sessionSearch');
      await page.setViewportSize({width,height:392});
      await page.evaluate(()=>window.onWindowEdges([0,136,0,0]));await frame();
      const lowered=await bounds('#btnAbout');
      check(lowered.y+lowered.height>=380 && lowered.y+lowered.height<=392,'键盘接管底部后不再保留手势条空隙',lowered);
      await page.evaluate(()=>{onWindowEdges([1,2,-9,0]);onWindowEdges('invalid');});
      check(await page.evaluate(()=>getComputedStyle($('#app')).borderBottomWidth==='0px'),'非法输入不重置现有安全区');
      await page.evaluate(e=>window.onWindowEdges(e),raw);
      await page.setViewportSize({width,height});await frame();await safe('#btnAbout #btnCloseDrawer','收回键盘后恢复上下安全距离');
      await page.setViewportSize({width:914,height:412});
      await page.evaluate(()=>window.onWindowEdges([136,63,0,63]));await frame();
      const rotated=await bounds('#btnCloseDrawer');
      check(rotated.x>=52 && rotated.y>=24 && await page.evaluate(()=>panel==='drawer' && $('#app').inert),
        '旋转后左侧避让摄像孔且保留当前面板',rotated);
    }
    check(!events.length,'无外部请求和页面错误',events);
  }finally{await page.close();}
}
(async()=>{
  const b=await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
  try{for(const c of cases)await test(b,c);console.log('ALL PASS',count);}
  finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
