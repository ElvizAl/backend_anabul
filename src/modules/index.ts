import { Hono } from 'hono'

import { userRoute } from '@/modules/user/user.route'
import { authRoute } from '@/modules/auth/auth.route'

export const modules = new Hono()
  .route('/auth', authRoute)
  .route('/users', userRoute)