import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// One Markdown file per blog post; the file name is the URL slug (/blog/<slug>/).
const blog = defineCollection({
  loader: glob({ base: './src/content/blog', pattern: '*.md' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    // "Na kratko" points shown above the post instead of the description.
    tldr: z.array(z.string()).optional(),
    // Drafts show in `npm run dev` only, never in the build.
    draft: z.boolean().default(false),
  }),
});

export const collections = { blog };
