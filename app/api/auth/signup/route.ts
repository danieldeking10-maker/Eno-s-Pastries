import { NextResponse } from 'next/server'
import { createSessionCookieValue, hashPassword } from '@/lib/auth'
import { isAdminEmail } from '@/lib/admin-access'
import prisma from '@/lib/prisma'
import { supabase } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

export async function POST(request: Request) {
  try {
    const rl = checkRateLimit(`signup:${getClientIp(request)}`, 5, 15 * 60 * 1000)
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many signup attempts. Try again in ${rl.retryAfterSeconds}s.` },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
      )
    }

    const body = await request.json().catch(() => ({}))
    const email = String(body?.email ?? '').trim().toLowerCase()
    const password = String(body?.password ?? '')
    const name = String(body?.name ?? '').trim()

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 })
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Please enter a valid email address' }, { status: 400 })
    }

    if (password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters long' }, { status: 400 })
    }

    // Check Prisma existing user if available
    try {
      const existing = await prisma.user.findUnique({ where: { email } })
      if (existing) {
        return NextResponse.json({ error: 'An account with this email already exists. Please sign in.' }, { status: 409 })
      }
    } catch (dbErr) {
      console.warn('[Signup] Prisma check unavailable, continuing with Supabase:', dbErr)
    }

    const isUserAdmin = isAdminEmail(email)
    const role = isUserAdmin ? 'ADMIN' : 'CUSTOMER'

    // Create user in Supabase Auth
    try {
      const { data: supaData, error: supaError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { name: name || email.split('@')[0] },
        },
      })
      if (supaError && !supaError.message.includes('already registered')) {
        console.warn('[Signup] Supabase signUp notice:', supaError.message)
      }
    } catch (supaEx) {
      console.warn('[Signup] Supabase signUp exception:', supaEx)
    }

    // Try saving in Prisma database if available
    try {
      const storedPassword = hashPassword(password)
      await prisma.user.create({
        data: {
          email,
          name: name || email.split('@')[0],
          password: storedPassword,
          role,
        },
      })
    } catch (prismaCreateErr) {
      console.warn('[Signup] Prisma create note (non-fatal):', prismaCreateErr)
    }

    // Send welcome email via Resend template 'welcome-enos-pastries'
    try {
      const { sendWelcomeEmail } = await import('@/lib/email')
      const emailResult = await sendWelcomeEmail(email, name || email.split('@')[0])
      if (!emailResult.success) console.warn('[Resend] Welcome email failed:', emailResult.error)
    } catch (emailErr) {
      console.warn('[Resend] Welcome email dispatch error:', emailErr)
    }

    const sessionCookie = createSessionCookieValue({ email, role })
    const res = NextResponse.json({ ok: true, email, role, canAccessAdmin: isUserAdmin })
    res.cookies.set('auth_session', sessionCookie, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 8 * 60 * 60,
    })

    return res
  } catch (e) {
    console.error('Signup error:', e)
    return NextResponse.json({ error: 'Signup failed. Please try again.' }, { status: 500 })
  }
}
