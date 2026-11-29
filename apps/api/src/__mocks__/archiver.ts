import { EventEmitter } from 'events';
import * as fs from 'fs';

function archiver(format: string, options?: any) {
  const emitter = new EventEmitter() as any;
  let targetStream: any = null;

  emitter.pipe = (dest: any) => {
    targetStream = dest;
    return dest;
  };

  emitter.file = (sourcePath: string, data: { name: string }) => {
    try {
      if (fs.existsSync(sourcePath)) {
        const content = fs.readFileSync(sourcePath);
        if (targetStream && typeof targetStream.write === 'function') {
          targetStream.write(content);
        }
      }
    } catch {}
    return emitter;
  };

  emitter.finalize = () => {
    setTimeout(() => {
      if (targetStream && typeof targetStream.end === 'function') {
        targetStream.end();
      }
      emitter.emit('close');
      emitter.emit('end');
    }, 30);
  };

  return emitter;
}

module.exports = archiver;
module.exports.default = archiver;
export default archiver;
