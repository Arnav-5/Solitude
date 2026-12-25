// Turns a HEIC photo into a JPEG that every browser can show. It runs apart from the page, so the app stays responsive.
// The converter is libheif 1.23.7 (LGPL-3.0), unchanged, from https://github.com/catdad-experiments/libheif-js
// It is only downloaded when a browser that cannot show HEIC meets such a photo.
importScripts('vendor/libheif-1.23.7.js');
const LONGEST = 1600; // pixels, which is plenty for the message list
let lib = null, queue = Promise.resolve();

async function convert(file) {
  const photos = new lib.HeifDecoder().decode(new Uint8Array(await file.arrayBuffer()));
  if (!photos.length) return null;
  const photo = photos[0], width = photo.get_width(), height = photo.get_height();
  const pixels = await new Promise(resolve => photo.display(new ImageData(width, height), resolve));
  photos.forEach(p => p.free());
  if (!pixels) return null;
  const full = new OffscreenCanvas(width, height); full.getContext('2d').putImageData(pixels, 0, 0);
  const scale = Math.min(1, LONGEST / Math.max(width, height));
  const small = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
  small.getContext('2d').drawImage(full, 0, 0, small.width, small.height);
  return small.convertToBlob({ type: 'image/jpeg', quality: .85 });
}

// One photo at a time, because each one needs a lot of memory while it is converted.
self.onmessage = ({ data: { id, file } }) => {
  queue = queue.then(async () => {
    let jpeg; // stays undefined if the converter could not be downloaded, and is null if the photo cannot be read
    try {
      lib = lib || await libheif({ locateFile: () => 'vendor/libheif-1.23.7.wasm' });
      jpeg = null; jpeg = await convert(file);
    } catch { }
    self.postMessage({ id, jpeg });
  });
};
