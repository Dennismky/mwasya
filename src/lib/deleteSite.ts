import { confirm3d, toast } from '../components/motion';

/**
 * Delete a site after a confirmation (it can't be undone). Mentors delete their own; the owner can delete anyone's.
 * The site goes offline at once and its custom domain is disconnected from our hosting, so it stops loading
 * (the mentor has to get in touch to come back). The mentor's account stays. Returns true when it was deleted.
 */
export async function deleteSite(s: { id: string; name: string; custom_domain?: string | null; subdomain?: string | null }): Promise<boolean> {
  const where = s.custom_domain ?? (s.subdomain ? `${s.subdomain}.mwasya.site` : 'its address');
  const ok = await confirm3d(
    `${s.name} goes offline at once and ${where} stops loading (its domain is disconnected). Its settings, logo, announcements and videos are deleted. Clients' Deriv accounts and money are not affected. This can't be undone.`,
    { title: `Delete ${s.name}?`, ok: 'Delete site', cancel: 'Keep it', danger: true, icon: '🗑' });
  if (!ok) return false;
  const r = await fetch(`/api/sites/${s.id}`, { method: 'DELETE', credentials: 'same-origin' });
  if (!r.ok) { toast('Could not delete that site.'); return false; }
  toast(`${s.name} deleted`);
  return true;
}
