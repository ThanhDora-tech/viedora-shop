import { generateText } from 'ai';
import { ConvexError, v } from 'convex/values';
import {
  action,
  internalMutation,
  mutation,
  query,
} from '../_generated/server';
import { isProjectOwner, requireProjectOwner } from '../auth';
import type { EntryId } from '@convex-dev/rag';
import { EXTRACT_MODEL } from './models';
import rag from './rag';
import { internal } from '../_generated/api';

export const canManage = query({
  args: {},
  handler: (ctx) => isProjectOwner(ctx),
});

export const addFile = action({
  args: {
    filename: v.string(),
    mimeType: v.string(),
    bytes: v.bytes(),
    category: v.optional(v.string()),
    visibility: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireProjectOwner(ctx);
    const { bytes, filename, mimeType, category } = args;
    const publicSample = args.visibility === 'public-sample';
    const acceptedTypes = new Set([
      'application/pdf',
      'text/plain',
      'text/csv',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);
    if (!acceptedTypes.has(mimeType)) {
      throw new ConvexError({
        code: 'BAD_REQUEST',
        message: 'Unsupported file type',
      });
    }
    if (bytes.byteLength > 10 * 1024 * 1024) {
      throw new ConvexError({
        code: 'BAD_REQUEST',
        message: 'File exceeds 10MB',
      });
    }
    const blob = new Blob([bytes], { type: mimeType });
    const storageId = await ctx.storage.store(blob);

    // Extract text
    let text: string;
    if (mimeType.includes('text') || mimeType.includes('plain')) {
      text = new TextDecoder().decode(bytes);
    } else {
      // Use AI to extract text from PDF/images
      const url = await ctx.storage.getUrl(storageId);
      if (!url)
        throw new ConvexError({
          code: 'ERROR',
          message: 'Failed to get file URL',
        });

      const result = await generateText({
        model: EXTRACT_MODEL,
        messages: [
          {
            role: 'system',
            content:
              'Extract all text content from this document. Return only the text, no explanations.',
          },
          {
            role: 'user',
            content: [
              {
                type: 'file',
                data: new URL(url),
                mediaType: mimeType,
                filename,
              },
            ],
          },
        ],
      });
      text = result.text;
    }

    // Never search legacy or unclassified documents from the public chatbot.
    const { entryId } = await rag.add(ctx, {
      namespace: publicSample ? 'viedora-public' : 'viedora-private',
      text,
      key: storageId,
      title: filename,
      metadata: { storageId, filename, category: category ?? null },
    });

    // Track in our table
    await ctx.runMutation(internal.bot.files._trackFile, {
      title: filename,
      category,
      storageId,
      entryId,
      visibility: args.visibility,
    });

    return { success: true };
  },
});

export const _trackFile = internalMutation({
  args: {
    title: v.string(),
    category: v.optional(v.string()),
    storageId: v.id('_storage'),
    entryId: v.string(),
    visibility: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert('botKnowledgeBase', {
      title: args.title,
      category: args.category,
      storageId: args.storageId,
      entryId: args.entryId,
      publicSample: args.visibility === 'public-sample',
      status: 'ready',
      createdAt: Date.now(),
    });
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const owner = await isProjectOwner(ctx);
    const files = await ctx.db
      .query('botKnowledgeBase')
      .order('desc')
      .collect();
    return files
      .filter(
        (file) =>
          owner || (file.publicSample === true && file.status === 'ready'),
      )
      .map(({ _id, title, category, status, publicSample }) => ({
        _id,
        title,
        category,
        status,
        publicSample: publicSample === true,
      }));
  },
});

export const deleteFile = mutation({
  args: { id: v.id('botKnowledgeBase') },
  handler: async (ctx, args) => {
    await requireProjectOwner(ctx);
    const file = await ctx.db.get(args.id);
    if (!file)
      throw new ConvexError({ code: 'NOT_FOUND', message: 'File not found' });
    if (file.entryId) {
      await rag.deleteAsync(ctx, { entryId: file.entryId as EntryId });
    }
    await ctx.storage.delete(file.storageId);
    await ctx.db.delete(args.id);
  },
});
