// What one upload request may carry: below the default request body limit of the frontend server.
export const MAX_UPLOAD_BYTES = 480 * 1024;

// Phone photos are scaled down in the browser: they upload faster and no backend needs an image library.
const MAX_EDGE = 1600;

// Re-encodes the photo as JPEG, at smaller sizes until it fits one request.
// A file the browser cannot decode goes up unchanged, and the page or the backend refuses it with a message.
export async function prepare(file: File): Promise<File> {
	const bitmap = await createImageBitmap(file).catch(() => null);
	if (!bitmap) return file;
	if (Math.max(bitmap.width, bitmap.height) <= MAX_EDGE && file.size <= MAX_UPLOAD_BYTES) return file;

	let edge = MAX_EDGE;
	for (;;) {
		const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(bitmap.width * scale);
		canvas.height = Math.round(bitmap.height * scale);
		const context = canvas.getContext('2d')!;
		context.fillStyle = '#fff';
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.8));
		if (!blob) return file;
		if (blob.size <= MAX_UPLOAD_BYTES || edge <= 200) return new File([blob], file.name, { type: 'image/jpeg' });
		edge = Math.round(edge * 0.75);
	}
}
