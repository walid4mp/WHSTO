const pb=require('protobufjs'),zlib=require('zlib'),fs=require('fs'),path=require('path');
const root=pb.loadSync(__dirname+'/svga.proto');const M=root.lookupType('com.opensource.svga.MovieEntity');
for(const f of process.argv.slice(2)){const m=M.decode(zlib.inflateSync(fs.readFileSync(f)));
 const imgs=Object.entries(m.images);const kinds={};for(const [k,v] of imgs){const t=v.slice(0,4).toString('hex');kinds[t]=(kinds[t]||0)+1}
 console.log(path.basename(f).slice(9,55),m.version,JSON.stringify(m.params),'images',imgs.length,JSON.stringify(kinds),'sprites',m.sprites.length,'audios',JSON.stringify(m.audios.map(a=>[a.audioKey,a.startFrame,a.totalTime])), 'clip',m.sprites.some(s=>s.frames.some(fr=>fr.clipPath)),'shapes',m.sprites.some(s=>s.frames.some(fr=>fr.shapes&&fr.shapes.length)),'matte',m.sprites.some(s=>s.matteKey));}
