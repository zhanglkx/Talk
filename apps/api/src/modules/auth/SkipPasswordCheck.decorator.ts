import { SetMetadata } from '@nestjs/common'

export const IS_SKIP_PASSWORD_CHECK = 'isSkipPasswordCheck'

export const SkipPasswordCheck = () => SetMetadata(IS_SKIP_PASSWORD_CHECK, true)
