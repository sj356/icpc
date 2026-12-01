/** 启动入口：node src/server.js */
const { app, bootstrap } = require('./app');

bootstrap();

const PORT = Number(process.env.PORT || 5178);
app.listen(PORT, () => {
  console.log('─'.repeat(64));
  console.log(`  ICPC 竞赛训练与协会管理平台`);
  console.log(`  后端 API : http://localhost:${PORT}/api`);
  console.log(`  管理前端 : http://localhost:${PORT}/          （同源托管 ../frontend）`);
  console.log(`  健康检查 : http://localhost:${PORT}/api/health`);
  console.log('  演示账号 : admin/admin123（超管）  president/123456（会长）');
  console.log('             coach/123456（教练）    director/123456（部长）');
  console.log('             member/123456（会员）   observer/123456（观察会员）');
  console.log('─'.repeat(64));
});
