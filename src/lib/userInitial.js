/** First letter of the name, falling back to the email. */
export function initialOf(user) {
  const name = String(user?.name || "").trim();
  if (name) return name[0].toUpperCase();
  const email = String(user?.email || "").trim();
  return email ? email[0].toUpperCase() : "?";
}
