'use strict';

// New tasks expose these shortcuts by the composer. In a thread they share
// the header's overflow menu. Exercise both paths with real taps.
async function tapSessionTool(page, selector) {
  const more = page.locator('#btnThreadActions');
  if (await more.isVisible()) await more.tap();
  await page.locator(selector).tap();
}

module.exports = {tapSessionTool};
