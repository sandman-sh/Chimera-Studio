// Per-browser identity: a random client ID and the chosen display name. No accounts; rooms are capability links.
const ID_KEY = "chimera.clientId";
const NAME_KEY = "chimera.name";

export function clientId(): string {
  let id = sessionStorage.getItem(ID_KEY) ?? localStorage.getItem(ID_KEY);
  if (!id || !/^[A-Za-z0-9_-]{6,40}$/.test(id)) {
    id = `c_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

export function savedName(): string {
  return localStorage.getItem(NAME_KEY) ?? "";
}

export function saveName(name: string) {
  localStorage.setItem(NAME_KEY, name.trim());
}
