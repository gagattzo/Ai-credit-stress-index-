'use strict';
(() => {
  const root = document.getElementById('stress-map-root');
  if (root && window.AIStressMap) {
    window.AIStressMap.mount(root, {endpoint: '/api/stress-map', allowIllustrative: false});
  }
})();
