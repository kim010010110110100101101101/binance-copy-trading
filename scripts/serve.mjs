import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
const mime = {'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.png':'image/png'};
const port = Number(process.env.PORT || 4173);
createServer(async (req,res)=>{
  try {
    const path = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const file = resolve('docs','.'+(path==='/'?'/index.html':path));
    if (!file.startsWith(resolve('docs')+sep) || !mime[extname(file)]) throw Error('404');
    const body = await readFile(file);
    res.writeHead(200,{'Content-Type':mime[extname(file)]+'; charset=utf-8','Cache-Control':'no-store'});
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+'/'));
