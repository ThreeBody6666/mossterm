#!/usr/bin/env node
// Exercise actual CSS transitions, browser history and touch input in a disposable profile.
const { chromium }=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const home=pathToFileURL(path.resolve(process.env.WEB_ASSETS||path.join(__dirname,'../src/www'),'index.html')).href;
const engines=fs.readFileSync(path.join(__dirname,'test-engines.js'),'utf8');
const fixture='('+engines.slice(engines.indexOf('function install()'),engines.indexOf('async function main()'))+')()';
async function main() {
  const b=await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
  let passed=0;
  const check=(ok,title,detail='')=>{assert.ok(ok,title+' '+JSON.stringify(detail));passed++;console.log('PASS ',title);};
  try {
    const page=await b.newPage({viewport:{width:390,height:802},locale:'zh-CN',isMobile:true,hasTouch:true,
      deviceScaleFactor:1.5,reducedMotion:'no-preference'});
    page.setDefaultTimeout(6500);
    const faults=[];
    page.on('pageerror',e=>faults.push(e.message));
    page.on('request',r=>{if(!r.url().startsWith('file:'))faults.push(r.url());});
    await page.addInitScript({content:fixture});
    await page.goto(home);await page.waitForFunction(()=>window.__cmReady && ACP.phase==='ready');
    const tap=s=>page.locator(s).first().tap(), evalPage=(f,x)=>page.evaluate(f,x);
    const settled=()=>page.waitForFunction(()=>!panelBackPending && !panelExit &&
      !document.querySelectorAll('.panel:not([hidden]),.scrim:not([hidden])').length);
    const opened=(id='drawer')=>page.waitForFunction(k=>panel===k && !panelBackPending && !panelExit &&
      !document.getElementById(k).getAnimations().length && !document.getElementById('scrim').getAnimations().length,id);
    const frame=()=>evalPage(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const capture=async name=>{
      if(!process.env.SCREENSHOTS)return;
      fs.mkdirSync(process.env.SCREENSHOTS,{recursive:true});
      await page.screenshot({path:path.join(process.env.SCREENSHOTS,'v95-'+name+'.png')});
    };
    const resize=async (width,height)=>{await page.setViewportSize({width,height});await frame();};
    const cdp=await page.context().newCDPSession(page);
    const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type:'touch'+type,
      touchPoints:['End','Cancel'].includes(type)?[]:[{x,y,id:1}]});
    await evalPage(()=>{
      const examples=['整理周末出行清单','首页布局和动效','把项目笔记整理成清单','检查离线安装流程'];
      for(const [i,title] of examples.entries())store.save({...state,id:'sample-'+i,title,
        messages:[{role:'user',text:title,starred:i===0}],engine:i===1?'antigravity':'codex',cwd:'/root',draft:''});
      store.flag('sample-3','archived',true);
    });
    await page.fill('#inp','留在本对话的草稿');
    await tap('#btnDrawer');await opened();await capture('history-light');
    check(await evalPage(()=>$('#app').inert && !$('#drawer').inert && $('#btnDrawer').getAttribute('aria-expanded')==='true'
      && document.activeElement===$('#btnCloseDrawer')),'会话记录打开后焦点进入返回按钮，背景不可点击');
    const sizes=[[390,802],[320,568],[360,352],[412,915],[580,318],[844,390],[768,1024],[1100,400],[1220,810]];
    for(const [w,h] of sizes){
      await resize(w,h);
      const result=await evalPage(()=>{
        const d=$('#drawer'),r=d.getBoundingClientRect(),s=getComputedStyle(d);
        const targets=['#btnNew2','#btnCloseDrawer','#btnFolders','#btnBatch','#sessionSearch','#sessionTabs button'];
        return {edge:[r.left,r.top,innerWidth-r.right,innerHeight-r.bottom],round:s.borderTopRightRadius,
          colors:lab.styles.at(-1).slice(1),right:document.elementFromPoint(innerWidth-1,0)?.closest('#drawer,#scrim')?.id,
          fits:d.scrollWidth<=d.clientWidth+1 && $('#sessionList').scrollWidth<=$('#sessionList').clientWidth+1 &&
            targets.every(id=>{const a=$(id).getBoundingClientRect();return a.width>=43 && a.height>=35 && a.left>=r.left && a.right<=r.right+1;})};
      });
      const width=Math.min(.89*w,(w>=568 && h<=440)?900:370);
      check(result.fits && result.colors.every(c=>c==='#a9b1ae') &&
        result.edge.every((n,i)=>Math.abs(n-(i===2?w-width:0))<1) &&
        result.round==='22px' && result.right==='scrim',
        '会话侧栏贴左、上下抵边，右上角仍可点遮罩 '+w+'×'+h,result);
      if([320,844,768].includes(w)) await capture('history-'+w);
    }
    await evalPage(()=>applyTheme('dark'));await frame();
    check(await evalPage(()=>lab.styles.at(-1).slice(1).every(v=>v==='#0f1a17')),'大屏深色侧栏按遮罩调整图标');
    await page.touchscreen.tap(1000,200);await settled();
    check(await evalPage(()=>!$('#app').inert && $('#inp').value==='留在本对话的草稿'),'点大屏遮罩退出后保留草稿');
    await resize(390,802);await tap('#btnDrawer');await opened();await capture('history-dark');
    check(await evalPage(()=>lab.styles.at(-1).slice(1).every(v=>v==='#0f1a17')),'手机深色侧栏保留右侧遮罩的图标对比');
    await evalPage(()=>{applyTheme('light');selectTab('archive');selectTab('stars');selectTab('drafts');});
    await page.waitForFunction(()=>!document.querySelector('#sessionTabs').getAnimations({subtree:true}).length);
    check(await evalPage(()=> {
      const tabs=$('#sessionTabs'),on=$('button.on',tabs);
      const shift=new DOMMatrixReadOnly(getComputedStyle(tabs,'::before').transform).m41;
      return on.dataset.filter==='drafts' && on.getAttribute('aria-pressed')==='true' &&
        $$('[aria-pressed=true]',tabs).length===1 && Math.abs(shift-2*on.getBoundingClientRect().width)<1 &&
        $$('.ditem').length===1 && $('#sessionList').textContent.includes('留在本对话');
    }),'快速切换三次后选中块、读屏状态与列表指向同一分类');
    await tap('#sessionTabs [data-filter=all]');await page.goBack();await settled();
    check(await evalPage(()=>!$('#app').inert && $('#btnDrawer').getAttribute('aria-expanded')==='false'
      && !history.state?.codexPanel),'浏览器返回移除面板记录，恢复主界面');
    for (const ratio of [.3,.7]) {
      const states=await evalPage(ratio=>{
        const trigger=$('#btnDrawer'),d=$('#drawer'),shade=$('#scrim');
        const read=()=>[d.getBoundingClientRect().left,+getComputedStyle(shade).opacity];
        const seek=()=>{
          const animations=[...d.getAnimations(),...shade.getAnimations()];
          for (const a of animations) {a.pause();a.currentTime=ratio*a.effect.getTiming().duration;}
          return read();
        };
        trigger.focus();trigger.click();
        const start=read(),into=seek();
        closePanel();
        const turn=read(),inactive=d.inert && !$('#app').inert && document.activeElement===trigger &&
          getComputedStyle(d).pointerEvents==='none' && getComputedStyle(shade).pointerEvents==='none';
        const back=seek();
        trigger.click();
        const again=read();
        return {start,into,turn,back,again,inactive,width:d.getBoundingClientRect().width};
      },ratio);
      const same=(a,b)=>Math.abs(a[0]-b[0])<1 && Math.abs(a[1]-b[1])<.012;
      check(Math.abs(states.start[0]+states.width)<1 && states.into[0]<0 && states.into[0]>-states.width &&
        same(states.into,states.turn) && states.inactive,'打开至 '+ratio*100+'% 后原位反向，立刻释放焦点与触摸',states);
      check(states.back[0]<states.turn[0] && same(states.back,states.again),
        '收起至 '+ratio*100+'% 再打开不跳位，遮罩同步',states);
      await opened();
      check(await evalPage(()=>history.state?.codexPanel && !$('#drawer').hidden && $('#app').inert),
        '旧返回回调不会关闭重新打开的会话记录 '+ratio*100+'%');
      await page.keyboard.press('Escape');await settled();
    }
    await evalPage(async ()=>{
      for(let i=0;i<5;i++){
        if(panel) closePanel(); else openDrawer();
        await new Promise(r=>setTimeout(r,75));
      }
    });
    await opened();
    check(await evalPage(()=>$$('.panel:not([hidden])').length===1 && history.state?.codexPanel),'连续切换五次最终状态正确');
    await evalPage(()=>{closePanel();$('#btnModel').click();});await opened('modelPicker');
    check(await evalPage(()=>$('#drawer').hidden && !$('#scrim').hidden && $('#app').inert &&
      getComputedStyle($('#scrim')).opacity==='1'),'收起途中立即打开模型面板，旧遮罩和清理事件不污染新面板');
    await page.goBack();await settled();
    await evalPage(()=>{openDrawer();requestAnimationFrame(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})));});
    await settled();
    check(await evalPage(()=>!$('#app').inert && !history.state?.codexPanel),'入场中 Escape 可立即关闭');
    const held=await evalPage(async ()=>{
      openDrawer();
      for(const a of [...$('#drawer').getAnimations(),...$('#scrim').getAnimations()]){
        a.pause();a.currentTime=a.effect.getTiming().duration*.25;
      }
      const point=(type,x)=>$('#sessionList').dispatchEvent(new PointerEvent(type,{
        bubbles:true,clientX:x,clientY:430,isPrimary:true,pointerId:91,pointerType:'touch'}));
      const pos=()=>$('#drawer').getBoundingClientRect().left;
      const start=pos();
      point('pointerdown',178);
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const resting=pos();
      point('pointermove',148);
      const pulled=pos();
      point('pointercancel',148);
      return [start,resting,pulled];
    });
    check(held[0]<-1 && Math.abs(held[1]-held[0])<1 && Math.abs(held[2]-held[0]+30)<1,
      '入场途中按住，页面停在触点下并从该处跟手移动',held);
    await opened();await page.keyboard.press('Escape');await settled();
    await tap('#btnDrawer');await opened();
    const pos=()=>evalPage(()=>[document.querySelector('#drawer').getBoundingClientRect().left,+getComputedStyle($('#scrim')).opacity]);
    await touch('Start',300,610);await touch('Move',225,610);await frame();
    const drag=await pos();
    const drawerWidth=await evalPage(()=>$('#drawer').getBoundingClientRect().width);
    check(Math.abs(drag[0]+75)<1 && Math.abs(drag[1]-(1-75/drawerWidth))<.01,'左滑跟手，遮罩透明度与实际位移一致',drag);
    await page.waitForTimeout(80);await touch('End');await opened();
    check((await pos())[0]===0,'短距离拖动后停住再松手，回到展开位置');
    await touch('Start',300,600);await touch('Move',80,600);await frame();await touch('Cancel');await opened();
    check((await pos())[0]===0,'系统取消手势时不按距离误关');
    // Host scheduling can stretch an immediate CDP release past the 50ms
    // stationary threshold. Supply real event timestamps for both decisions.
    const reversed=await evalPage(()=>{
      const list=$('#sessionList');
      for (const [type,x,t] of [['pointerdown',290,0],['pointermove',45,180],['pointermove',112,214],['pointerup',112,218]]) {
        const e=new PointerEvent(type,{bubbles:true,pointerType:'touch',pointerId:58,isPrimary:true,clientX:x,clientY:610});
        Object.defineProperty(e,'timeStamp',{value:t});list.dispatchEvent(e);
      }
      return panel==='drawer';
    });
    check(reversed,'反向快速滑回时，即使过了距离阈值也保留抽屉');
    await opened();
    // Feed the browser a continuous drag. A 185px jump in one input sample is
    // interpreted as a fling even on an empty page and can consume the next tap.
    await touch('Start',300,610);
    for (const x of [276,248,210,180,150,127,115]) await touch('Move',x,610);
    await frame();await page.waitForTimeout(60);await touch('End');await settled();
    check(await evalPage(()=>!$('#app').inert && !history.state?.codexPanel && $('#inp').value==='留在本对话的草稿'),'向左滑过阈值收起会话记录并保留原草稿');
    await tap('#btnDrawer');await opened();
    check(await evalPage(()=>$('#drawer').getBoundingClientRect().left===0),'滑动后单次点击即可重新打开');
    await evalPage(()=>{
      const list=$('#sessionList');
      for(let i=0;i<20;i++)list.appendChild(list.firstElementChild.cloneNode(true));
    });
    const row=await page.locator('[data-chat]').first().boundingBox();
    const y=Math.round(row.y+row.height/2);
    await touch('Start',239,y);await touch('Move',146,y);await frame();await touch('Cancel');await opened();
    check(await evalPage(()=>panel==='drawer' && $('#inp').value==='留在本对话的草稿'),'拖动记录行不误进其他对话');
    await touch('Start',168,620);await touch('Move',169,580);await touch('Move',170,460);await touch('Move',171,350);await touch('End');
    await frame();
    check(await evalPage(()=>panel==='drawer' && $('#sessionList').scrollTop>0 && !drawerDrag),'会话列表纵向滑动保持原生滚动');
    await evalPage(()=>closePanel());await settled();
    await evalPage(()=>{Workbench.page('旧页面',{body:'旧内容'});closePanel();Workbench.page('新页面',{body:'保留新内容'});});
    await opened('work');
    check(await evalPage(()=>$('#workBody').textContent==='保留新内容'),'同一工作面板重开后新内容未被旧动画清除');
    await tap('#workClose');await settled();
    check(await evalPage(()=>!$('#workBody').innerHTML && !$('#app').inert),'工作面板退出后回收旧内容');
    await evalPage(()=>{
      openDrawer();
      for (const a of [...$('#drawer').getAnimations(),...$('#scrim').getAnimations()]) a.finish();
    });
    const flicked=await evalPage(()=>{
      const list=$('#sessionList');
      // Two samples from a short flick with exact spacing, independent of host CPU load.
      for(const [type,x,t] of [['pointerdown',260,0],['pointermove',240,20],['pointermove',215,42],['pointerup',215,48]]) {
        const e=new PointerEvent(type,{bubbles:true,clientX:x,clientY:526,pointerType:'touch',pointerId:11,isPrimary:true});
        Object.defineProperty(e,'timeStamp',{value:t});list.dispatchEvent(e);
      }
      return !panel;
    });
    check(flicked,'快速短滑可按速度关闭，无需拖满距离');
    await settled();
    for (const ratio of [.3,.7]) {
      const held=await evalPage(async fraction=>{
        const sheet=$('#enginePicker'),shade=$('#scrim'),heading=$('#engineHeading');
        const sample=()=>[sheet.getBoundingClientRect().top,+getComputedStyle(shade).opacity];
        const point=(type,y)=>heading.dispatchEvent(new PointerEvent(type,{
          bubbles:true,clientX:140,clientY:y,pointerType:'touch',pointerId:12,isPrimary:true
        }));
        $('#btnEngine').click();
        for(const a of [...sheet.getAnimations(),...shade.getAnimations()]) {
          a.pause();a.currentTime=fraction*a.effect.getTiming().duration;
        }
        const from=sample(), y=Math.round(from[0]+28);
        point('pointerdown',y);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const grabbed=sample();
        point('pointermove',y+25);
        const moved=sample();
        point('pointercancel',y+25);
        return {from,grabbed,moved,rest:sheet.offsetTop};
      },ratio);
      check(held.from[0]>held.rest+.5 && Math.abs(held.grabbed[0]-held.from[0])<1 &&
        Math.abs(held.grabbed[1]-held.from[1])<.015 && Math.abs(held.moved[0]-held.from[0]-25)<1,
        '底部面板入场 '+ratio*100+'% 接手拖动时位置和遮罩连续',held);
      await opened('enginePicker');
      check(await evalPage(()=>!sheetDrag && !$('#enginePicker').style.transform && !$('#scrim').style.opacity),
        '系统取消触摸后面板复位，不残留手势样式');
      const h=await page.locator('#engineHeading').boundingBox();
      const x=Math.round(h.x+10),y=Math.round(h.y+h.height/2);
      await touch('Start',x,y);
      for (let dy=15;dy<=135;dy+=15) await touch('Move',x,y+dy);
      await frame();
      check(await evalPage(()=>sheetDrag?.offset>110),'标题区下拉不被原生纵向滚动抢走');
      await page.waitForTimeout(70);await touch('End');await settled();
      const level=await evalPage(fraction=>{
        const picker=$('#modelPicker'),trigger=$('#btnModel');
        const read=()=>[picker.getBoundingClientRect().top,+getComputedStyle(picker).opacity];
        const seek=()=>{
          for(const a of picker.getAnimations()) {a.pause();a.currentTime=fraction*a.effect.getTiming().duration;}
          return read();
        };
        trigger.focus();trigger.click();
        const opening=seek();closePanel();
        const closing=read(),retiring=seek();
        trigger.click();
        return {opening,closing,retiring,reopened:read()};
      },ratio);
      const same=(a,b)=>Math.abs(a[0]-b[0])<1 && Math.abs(a[1]-b[1])<.015;
      check(level.opening[1]>0 && level.opening[1]<1 && same(level.opening,level.closing) &&
        level.retiring[1]<level.opening[1] && same(level.retiring,level.reopened),
        '连续开关思考强度浮窗 '+ratio*100+'% 可原位反向',level);
      await opened('modelPicker');
      check(await evalPage(()=>document.activeElement===$('#effortModel') && !$('#effortRange').disabled &&
        $$('.panel:not([hidden])').length===1),'旧动画不会抢走已重开浮窗的焦点');
      await page.keyboard.press('Escape');await settled();
    }
    // An Android WebView can report canGoBack() == false while a panel is open.
    // Exercise the actual Activity entry point without a browser history entry.
    const depth=await evalPage(()=>{appInfo.nativeBack=true;return history.length;});
    await tap('#btnDrawer');await opened();
    check(await evalPage(n=>history.length===n && !history.state?.codexPanel && onSystemBack()===true &&
      !panel && !!panelExit && onSystemBack()===true,depth),'Android 返回不依赖网页历史，退出动画内再按也不退出应用');
    await settled();
    check(await evalPage(()=>onSystemBack()===false && !$('#app').inert && $('#inp').value==='留在本对话的草稿'),
      '回到主页后才将返回交给系统，原草稿保留');
    await evalPage(()=>{openDrawer();requestAnimationFrame(()=>window.onSystemBack());});await settled();
    check(await evalPage(()=>$('#drawer').hidden && !panelBackPending),'Android 返回可中断尚未结束的开场动画');
    await evalPage(()=>{
      Workbench.page('编辑中',{body:'保留',guard:()=>false});
    });
    await opened('work');
    check(await evalPage(()=>onSystemBack() && panel==='work' && $('#workBody').textContent==='保留'),
      '未保存内容拒绝离开时 Android 返回保留当前页');
    check(await evalPage(()=>{
      Workbench.page('子页',{back:()=>Workbench.page('上一级')});
      return onSystemBack() && panel==='work' && $('#workTitle').textContent==='上一级' && onSystemBack() && !panel;
    }),'工作面板逐层返回，不跳过上一级');
    await settled();await tap('#btnModel');await opened('modelPicker');
    check(await evalPage(()=>{
      const grants=[];Codex.acpPermission=(id,choice)=>grants.push([id,choice]);
      state.busy=true;requestApproval({requestId:'test',title:'仅供离线测试'});
      const ok=$('#permission').open && onSystemBack() && !$('#permission').open && panel==='modelPicker' &&
        grants.length===1 && grants[0][0]==='test' && grants[0][1]===false;
      state.busy=false;delete Codex.acpPermission;
      return ok && onSystemBack() && !panel;
    }),'Android 返回先拒绝权限请求，第二次只关闭模型面板');
    await settled();
    await page.fill('#inp','/');
    check(await evalPage(()=>!$('#commandList').hidden && onSystemBack() && $('#commandList').hidden && $('#inp').value==='/'),
      'Android 返回可单独收起指令建议，不删除输入');
    await page.fill('#inp','留在本对话的草稿');
    check(await evalPage(()=>{
      const button=$('#btnAdd');
      const press=(type,y)=>button.dispatchEvent(new PointerEvent(type,{
        bubbles:true,pointerType:'touch',pointerId:23,isPrimary:true,clientY:y
      }));
      press('pointerdown',20);press('pointerup',20);
      const quick=button.hasAttribute('data-press');
      press('pointerdown',20);press('pointermove',42);
      return quick && !button.hasAttribute('data-press');
    }),'短按有可见反馈，转为滚动时立即撤销');
    for (const ratio of [.3,.7]) {
      const result=await evalPage(fraction=>{
        const sheet=$('#actions'), grip=$('.sheet-grip',sheet);
        $('#btnAdd').click();
        for (const a of [sheet,$('#scrim')].flatMap(n=>n.getAnimations())) {
          a.pause();a.currentTime=fraction*a.effect.getTiming().duration;
        }
        const point=(type,y)=>grip.dispatchEvent(new PointerEvent(type,{
          bubbles:true,clientX:150,clientY:y,pointerType:'touch',pointerId:55,isPrimary:true
        }));
        const read=()=>[sheet.getBoundingClientRect().top,+getComputedStyle(sheet).opacity,+getComputedStyle($('#scrim')).opacity,getComputedStyle(sheet).clipPath,getComputedStyle($('#app')).transform];
        const from=read();
        point('pointerdown',250);
        const held=read();
        point('pointermove',280);
        const moved=read();
        point('pointercancel',280);
        return {from,held,moved};
      },ratio);
      const {from,held,moved}=result;
      check(Math.abs(from[0]-held[0])<1 && Math.abs(held[1]-from[1])<.01 && Math.abs(moved[1]-from[1])<.01 &&
        Math.abs(held[2]-from[2])<.01 && Math.abs(moved[0]-held[0]-30)<1 &&
        from[3]==='none' && from[4]==='none',
        '加号展开到 '+ratio*100+'% 接手拖动使用纯 GPU 位移与透明，无 clip-path 与整屏缩放',result);
      await opened('actions');
      check(await evalPage(()=>!$('#actions').style.clipPath && !$('#actions').style.opacity &&
        !$('#actions').style.transform && !$('#app').style.transform),'取消后不残留位移和透明样式');
      await evalPage(()=>closePanel());await settled();
    }
    const reveal=await evalPage(()=>{
      const sheet=$('#actions');
      window.clickFeedback=[];
      Codex.touchFeedback=step=>clickFeedback.push(step);
      $('#btnAdd').click();
      const anim=sheet.getAnimations().find(a=>a.transitionProperty==='transform');
      if (!anim) return false;
      anim.pause();anim.currentTime=90;
      const partial=getComputedStyle(sheet).transform;
      closePanel();
      return partial!=='none' && getComputedStyle(sheet).transform===partial &&
        !clickFeedback.length && sheet.inert;
    });
    check(reveal,'添加面板沿纯 GPU 位移展开，途中反向连续且程序触发不振动');
    await settled();
    await tap('#btnAdd');await opened('actions');
    check(await evalPage(()=>clickFeedback.length===1 && !clickFeedback[0]),'触摸加号只请求一次系统触感');
    const grip=await page.locator('#actions .sheet-grip').boundingBox();
    const gx=grip.x+grip.width/2,gy=grip.y+grip.height/2;
    await touch('Start',gx,gy);
    for(let dy=15;dy<=60;dy+=15) await touch('Move',gx,gy+dy);
    await frame();
    check(await evalPage(()=>sheetDrag?.offset>40 && getComputedStyle($('#app')).transform==='none'),
      '拖拽短横线跟手下拉且保持底层页面不缩放');
    await touch('Cancel');await opened('actions');
    check(await evalPage(()=>!sheetDrag && !$('#actions').style.transform && !$('#app').style.transform),
      '系统取消拖拽时恢复面板位置');
    await evalPage(()=>{closePanel();document.documentElement.dataset.haptics='off';});
    await settled();
    await page.emulateMedia({reducedMotion:'reduce'});
    await tap('#btnAdd');
    check(await evalPage(()=>clickFeedback.length===1 && !$('#actions').getAnimations({subtree:true}).length &&
      getComputedStyle($('#app')).transform==='none'),'关闭触感且减少动态效果时添加面板直接显示，背景保持原大小');
    await evalPage(()=>closePanel());await settled();
    const reduced=await evalPage(()=>{
      openDrawer();selectTab('stars');
      const ok=($('#drawer').getBoundingClientRect().left===0 && !$('#drawer').getAnimations({subtree:true}).length &&
        !$('#scrim').getAnimations().length);
      closePanel();return ok && $('#drawer').hidden && $('#scrim').hidden && !panelExit;
    });
    check(reduced,'减少动态效果下打开、切换分类与关闭均无位移动画');
    await settled();
    await require('./reading-cases')(page,check,capture);
    check(!faults.length,'本地动效测试无页面故障或网络请求',faults);
    console.log('ALL PASS',passed);
  } finally { await b.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
