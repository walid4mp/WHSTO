// يستخرج إطاراً وسطياً والصوت من ملف SVGA للفحص
const pb=require('protobufjs'),zlib=require('zlib'),fs=require('fs');
const M=pb.loadSync(__dirname+'/svga.proto').lookupType('com.opensource.svga.MovieEntity');
const [f,out]=process.argv.slice(2);const m=M.decode(zlib.inflateSync(fs.readFileSync(f)));
const n=m.params.frames;
// صورة الإطار الأوسط: السبرايت الظاهر في الإطار n/2
const mid=Math.floor(n*0.6);const sp=m.sprites.find(s=>s.frames[mid]&&s.frames[mid].alpha>0);
fs.writeFileSync(out+'.png',m.images[sp.imageKey]);fs.writeFileSync(out+'.mp3',m.images[m.audios[0].audioKey]);
const fr=sp.frames[mid];console.log(sp.imageKey,JSON.stringify(fr.layout),JSON.stringify(fr.transform),fr.alpha);
