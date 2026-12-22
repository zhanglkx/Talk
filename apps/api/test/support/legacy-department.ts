import type { EntityManager } from 'typeorm'

// 回放旧迁移时表里还没有 manager_id。使用当前实体插入会额外写入这个列的默认值。
export async function insertLegacyDepartment(manager: EntityManager, id: string) {
  await manager.query('INSERT INTO departments (id, name) VALUES ($1, $2)', [id, `测试部-${id}`])
}
