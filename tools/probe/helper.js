function run(argv) {
ObjC.import('Foundation');
ObjC.bindFunction('mach_task_self', ['unsigned int', []]);
ObjC.bindFunction('mach_host_self', ['unsigned int', []]);
ObjC.bindFunction('host_processor_info', ['int', ['unsigned int', 'int', 'void *', 'void *', 'void *']]);
ObjC.bindFunction('vm_deallocate', ['int', ['unsigned int', 'unsigned long', 'unsigned long']]);
ObjC.bindFunction('memcpy', ['void *', ['void *', 'unsigned long', 'unsigned long']]);
ObjC.bindFunction('read', ['long', ['int', 'void *', 'unsigned long']]);
ObjC.bindFunction('write', ['long', ['int', 'void *', 'unsigned long']]);
var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function dec(s) { var o = []; s = s.replace(/=+$/, ''); for (var i = 0; i < s.length; i += 4) { var n = 0; for (var j = 0; j < 4; j++) n = (n << 6) | (i + j < s.length ? A.indexOf(s[i + j]) : 0); o.push(n >> 16 & 255); if (i + 2 < s.length) o.push(n >> 8 & 255); if (i + 3 < s.length) o.push(n & 255); } return o; }
function bytes(d) { return dec(ObjC.unwrap(d.base64EncodedStringWithOptions(0))); }
function u32(a, at) { return (a[at] | a[at + 1] << 8 | a[at + 2] << 16 | a[at + 3] << 24) >>> 0; }
var host = $.mach_host_self(), task = $.mach_task_self();
var count = $.NSMutableData.dataWithLength(4), at = $.NSMutableData.dataWithLength(8), size = $.NSMutableData.dataWithLength(4);
function cores() {
  if ($.host_processor_info(host, 2, count.mutableBytes, at.mutableBytes, size.mutableBytes) !== 0) return '';
  var p = bytes(at), from = u32(p, 0) + u32(p, 4) * 4294967296, long = u32(bytes(size), 0) * 4;
  var copy = $.NSMutableData.dataWithLength(long);
  $.memcpy(copy.mutableBytes, from, long);
  $.vm_deallocate(task, from, long);
  var b = bytes(copy), out = [];
  for (var i = 0; i + 16 <= long; i += 16) { var idle = u32(b, i + 8), busy = u32(b, i) + u32(b, i + 4) + u32(b, i + 12); out.push(busy.toString(36) + '.' + idle.toString(36)); }
  return out.join(' ');
}
var input = $.NSMutableData.dataWithLength(1024), held = '';
for (;;) {
  var end = held.indexOf('\n');
  if (end < 0) {
    var got = $.read(0, input.mutableBytes, 1024);
    if (!(got > 0)) return;
    held += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input.subdataWithRange($.NSMakeRange(0, got)), 4));
    continue;
  }
  held = held.slice(end + 1);
  var answer = $('\x01' + argv[0] + ' ' + cores() + '\x02\n').dataUsingEncoding(4);
  $.write(1, answer.bytes, answer.length);
}
}
