const API_URL = import.meta.env.VITE_API_URL || "";

export const apiUrl = (path) => `${API_URL}${path}`;

export const parseApiResponse = async (response, fallbackMessage = "The API request failed.") => {
  const responseText = await response.text();
  let result;
  try {
    result = responseText ? JSON.parse(responseText) : {};
  } catch {
    const responsePath = response.url ? new URL(response.url).pathname : "the requested endpoint";
    throw new Error(
      `Expected JSON from ${responsePath}, but received a non-JSON response (HTTP ${response.status}, ${response.headers.get("content-type") || "unknown content type"}). Check the API URL and server route.`,
    );
  }
  if (!response.ok) throw new Error(result?.message || fallbackMessage);
  return result;
};
