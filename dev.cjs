const { concurrently } = require('concurrently');
const env = require('dotenv').config({path: '.env.local',quiet:true}).parsed || {};
if (process.env.FORCE_DB_BRANCH !== 'dev' || !process.env.SUDA_DATABASE_URL || !process.env.MIAODA_APP_ID) {
  console.error('请按 README 配置自己的妙搭开发环境。');
  process.exit(1);
}
if (process.env.SUDA_WEBUSER) {
  try { JSON.parse(process.env.SUDA_WEBUSER); }
  catch { process.env.SUDA_WEBUSER = process.env.SUDA_WEBUSER.replaceAll(String.fromCharCode(92,34), '"'); JSON.parse(process.env.SUDA_WEBUSER); }
}
Object.assign(process.env, { NODE_ENV:'development', MIAODA_LOCAL_DEV:'1', SERVER_HOST:'localhost', SERVER_PORT:'3000', CLIENT_DEV_PORT:'8080' });
concurrently([{name:'api',command:'nest start --watch'}, {name:'web',command:'vite --strictPort --host localhost --config vite.config.ts'}], {killOthersOn:['failure']}).result.catch(()=>process.exitCode=1);
