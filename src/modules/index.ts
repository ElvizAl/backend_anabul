import { Hono } from 'hono'

import { userRoute } from '@/modules/user/user.route'
import { authRoute } from '@/modules/auth/auth.route'
import { chatRoute } from '@/modules/chat/chat.route'
import { catRoute } from '@/modules/cat/cat.route'
import { screeningRoute } from '@/modules/screening/screening.route'

export const modules = new Hono()
  .route('/auth', authRoute)
  .route('/cats', catRoute)
  .route('/chats', chatRoute)
  .route('/screenings', screeningRoute)
  .route('/users', userRoute)
