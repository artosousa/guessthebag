/** Typed querySelector that fails loudly when markup and script drift apart. */
export function $<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Missing element: ${selector}`);
  return el;
}

let snackbarTimer: number | undefined;

/** Material Web has no snackbar component, so the layout ships a small one. */
export function showSnackbar(message: string, ms = 4000): void {
  const el = document.getElementById('snackbar');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  window.clearTimeout(snackbarTimer);
  snackbarTimer = window.setTimeout(() => el.classList.remove('show'), ms);
}

/** Resolves once the Turnstile script (loaded async) has defined window.turnstile. */
export function waitForTurnstile(timeoutMs = 10_000): Promise<TurnstileApi> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (window.turnstile) return resolve(window.turnstile);
      if (Date.now() - started > timeoutMs) return reject(new Error('Turnstile did not load'));
      window.setTimeout(check, 100);
    };
    check();
  });
}

/** Shrinks a phone photo to at most maxSide px and re-encodes it as JPEG. */
export async function resizeImage(file: File, maxSide = 1600, quality = 0.85): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode image'))),
      'image/jpeg',
      quality,
    ),
  );
}