import { Hono } from 'hono'

import { userRoute } from './user/user.route'
import { authRoute } from './auth/auth.route'

export const modules = new Hono()
  .route('/auth', authRoute)
  .route('/users', userRoute)