// Recipe photos are shrunk in the browser before saving, so each page fits in one
// Firestore document (1 MB limit) while the handwriting stays readable.

const MAX_CHARS = 900000; // data URL length; leaves room under Firestore's 1 MiB document limit

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't open that photo")); };
    img.src = url;
  });
}

// Returns { data: 'data:image/jpeg;base64,...', w, h }.
export async function shrinkPhoto(file) {
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let side = 2000;
  let quality = 0.82;
  for (let tries = 0; tries < 8; tries++) {
    const s = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.round(img.naturalWidth * s);
    canvas.height = Math.round(img.naturalHeight * s);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.length <= MAX_CHARS) return { data, w: canvas.width, h: canvas.height };
    if (quality > 0.62) quality -= 0.1;
    else side = Math.round(side * 0.85);
  }
  throw new Error('That photo is too big to save');
}
