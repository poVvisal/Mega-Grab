/******/ (() => { // webpackBootstrap
/******/ 	"use strict";

window.addEventListener('message', (event) => {
    // Ignore self messages
    if (event.source === window) {
        console.log('Ignoring self message', event.data);
        return;
    }
    console.log('Message received in iframe:', event.data);
});
setInterval(() => {
    const buffer = new ArrayBuffer(16); // 16 bytes
    const view = new Uint8Array(buffer);
    // Fill with test data
    for (let i = 0; i < view.length; i += 1) {
        view[i] = i;
    }
    window.postMessage({ ping: true, tunnel__0n: true }, '*');
}, 5000);

/******/ })()
;