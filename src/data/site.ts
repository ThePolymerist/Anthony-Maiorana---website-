export const site = {
  name: 'Anthony Maiorana',
  familiarName: 'Tony',
  url: 'https://anthonymaiorana.com',
  description: 'The personal workshop of Anthony Maiorana, PhD. Chemistry, medical devices, The Polymerist, and experiments in building useful things.',
  location: 'Washington, DC',
  linkedin: 'https://www.linkedin.com/in/tonymaiorana/',
  github: 'https://github.com/ThePolymerist',
  repository: 'https://github.com/ThePolymerist/Anthony-Maiorana---website-',
  polymerist: 'https://polymerist.substack.com',
  leanLab: 'https://polymerist.substack.com/p/the-lean-lab',
};

export const navigation = [
  { href: '/about/', label: 'Experience & About' },
  { href: '/writing/', label: 'Writing' },
  { href: 'https://blyg.anthonymaiorana.com/', label: 'Notes' },
  { href: '/speaking/', label: 'Speaking & Conferences' },
  { href: '/publications/', label: 'Publications' },
  { href: '/projects/', label: 'Projects' },
  { href: '/contact/', label: 'Contact' },
];

export function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(value));
}
