import { Module } from '@nestjs/common'
import { AuthController } from '@/modules/auth/auth.controller.js'

@Module({
  imports: [],
  controllers: [AuthController],
  providers: [],
})
export class AuthModule {}
