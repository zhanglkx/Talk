import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

@Injectable()
export class RbacService {
  constructor(@InjectDataSource() private readonly datasource: DataSource) {}

  async service() {}
}
