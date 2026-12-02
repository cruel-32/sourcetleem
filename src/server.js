"use strict";
// 웹 모드 진입점: npm start → 브라우저로 http://localhost:4178 접속
const { createApp } = require("./app");

const PORT = Number(process.env.PORT || 4178);
const server = createApp().listen(PORT, '127.0.0.1', () => {
  console.log(`SourceTree Node: http://127.0.0.1:${server.address().port}`);
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
