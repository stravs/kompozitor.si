import { getCollection } from 'astro:content';

/** Published blog posts, newest first. Drafts are included only in dev. */
export async function getPosts() {
  const posts = await getCollection('blog', ({ data }) => import.meta.env.DEV || !data.draft);
  return posts.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export const formatDate = (date: Date) => new Intl.DateTimeFormat('sl-SI', { dateStyle: 'long' }).format(date);
