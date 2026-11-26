import { PrismaClient } from '@prisma/client'

function resolveSqliteUrl(): string | undefined {
  const rawUrl = (process.env.DATABASE_URL || '').replace(/['"\r\n\s]/g, '').trim()
  if (rawUrl && rawUrl.startsWith('file:')) {
    return rawUrl
  }
  return undefined
}

const sqliteUrl = resolveSqliteUrl()

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(sqliteUrl ? { datasources: { db: { url: sqliteUrl } } } : {}),
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

export function isDatabaseConfigured(): boolean {
  const url = (process.env.DATABASE_URL || '').trim()
  return url.startsWith('file:') || url.startsWith('postgresql://') || url.startsWith('postgres://')
}

export default prisma