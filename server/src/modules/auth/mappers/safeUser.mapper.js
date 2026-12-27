export const SAFE_USER_SELECT = Object.freeze({
  id: true,
  name: true,
  email: true,
  role: true,
});

export function mapSafeUser(user) {
  if (!user) {
    return null;
  }
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}
