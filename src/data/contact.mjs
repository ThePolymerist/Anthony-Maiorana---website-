export const contactEndpoint = 'https://contact-api.anthonymaiorana.com/submit';
export const contactAction = 'website_contact';

export const contactLimits = Object.freeze({
  name: 100,
  email: 254,
  organization: 160,
  message: 5000,
  token: 2048,
  requestBytes: 32 * 1024,
});

export const contactReasons = Object.freeze({
  opportunity: 'Professional opportunity',
  collaboration: 'Collaboration',
  speaking: 'Speaking or media inquiry',
  general: 'General inquiry',
});
