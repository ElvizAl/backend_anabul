import { Hono } from 'hono'

import { userRoute } from '@/modules/user/user.route'
import { authRoute } from '@/modules/auth/auth.route'
import { chatRoute } from '@/modules/chat/chat.route'

export const modules = new Hono()
  .route('/auth', authRoute)
  .route('/chats', chatRoute)
  .route('/users', userRoute)
