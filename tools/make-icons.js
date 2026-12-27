#!/usr/bin/env node
// Regenerate only when the original vector changes. The APK build reads the checked-in PNGs.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname,'../src/launcher');

async function main() {
  const source = fs.readFileSync(path.join(directory,'icon.svg')).toString('base64');
  const browser = await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
  try {
    const page = await browser.newPage();
    const icons = await page.evaluate(async svg => {
      const image = new Image();
      image.src = 'data:image/svg+xml;base64,' + svg;
      await image.decode();
      const output = {};
      for (const [type,sizes] of [['foreground',[108,162,216,324,432]],['square',[48,72,96,144,192]],['round',[48,72,96,144,192]]]) {
        for (const size of sizes) {
          const large = document.createElement('canvas');
          const n = large.width = large.height = size * 4;
          const context = large.getContext('2d');
          if (type !== 'foreground') {
            context.fillStyle = 'white';
            if (type === 'round') {
              context.beginPath();context.arc(n/2,n/2,n/2,0,2*Math.PI);context.clip();
            }
            context.fillRect(0,0,n,n);
          }
          const inset = type === 'foreground' ? 0 : -n/4;
          context.drawImage(image,inset,inset,n-2*inset,n-2*inset);
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(large,0,0,size,size);
          output[type+'-'+size+'.png'] = canvas.toDataURL('image/png').split(',')[1];
        }
      }
      return output;
    },source);
    for (const [name,encoded] of Object.entries(icons)) fs.writeFileSync(path.join(directory,name),Buffer.from(encoded,'base64'));
    console.log('Launcher PNGs:',Object.keys(icons).length);
  } finally { await browser.close(); }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
