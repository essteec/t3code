export async function readPersonalResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
        ? body.error
        : `Request failed with HTTP ${response.status}`;
    throw new Error(message);
  }
  if (body === null) throw new Error("Unexpected non-JSON response from personal API.");
  return body as T;
}
