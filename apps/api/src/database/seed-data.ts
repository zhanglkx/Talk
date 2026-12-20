import type { DepartmentEntity } from '@/modules/organization/department.entity.js'
import type { EmployeeEntity } from '@/modules/organization/employee.entity.js'

// 部门名称可能被修改，员工初始化时按固定 ID 关联部门，不依赖名称或数组顺序。
export const demoDepartments = {
  engineering: { id: '019aaf98-f000-7000-8000-000000000101', name: '研发部' },
  marketing: { id: '019aaf98-f000-7000-8000-000000000102', name: '市场部' },
  finance: { id: '019aaf98-f000-7000-8000-000000000103', name: '财务部' },
  administration: { id: '019aaf98-f000-7000-8000-000000000104', name: '行政部' },
} as const satisfies Record<string, Pick<DepartmentEntity, 'id' | 'name'>>

type DemoEmployee = Readonly<Omit<EmployeeEntity, 'passwordHash' | 'department'>>

// 登录接入前，开发和测试共用同一位虚构申请人。其他环境缺少身份时由守卫拒绝请求。
export const FIXED_APPLICANT_ID = '019aaf98-f000-7000-8000-000000000001'

// 从固定工号生成身份，调整名单顺序或修改姓名都不会改变 ID 和登录账号。
function generateEmployees(departmentId: string, namesByNumber: Record<number, string>) {
  const employees: Record<string, DemoEmployee> = {}
  for (const [employeeNumber, userName] of Object.entries(namesByNumber)) {
    const uid = `emp${employeeNumber}`
    employees[uid] = {
      id: `019aaf98-f000-7000-8000-${employeeNumber.padStart(12, '0')}`,
      uid,
      userName,
      departmentId,
      enabled: true,
      hasChangedInitialPassword: false,
    }
  }
  return employees
}

// 保留已有两人的身份和部门，其余员工按部门分配独立的工号段。
export const demoEmployees: Readonly<Record<string, DemoEmployee>> = {
  alice: {
    id: FIXED_APPLICANT_ID,
    uid: 'alice',
    userName: 'Alice',
    departmentId: demoDepartments.engineering.id,
    enabled: true,
    hasChangedInitialPassword: false,
  },
  bob: {
    id: '019aaf98-f000-7000-8000-000000000202',
    uid: 'bob',
    userName: 'Bob',
    departmentId: demoDepartments.marketing.id,
    enabled: true,
    hasChangedInitialPassword: false,
  },
  ...generateEmployees(demoDepartments.engineering.id, {
    203: '林知远',
    204: '顾言秋',
    205: '陈嘉禾',
    206: '苏雨澄',
    207: '程子安',
    208: '叶星遥',
    209: '沈若宁',
    210: '陆明川',
    211: '姜予夏',
    212: '周景行',
    213: '许文清',
    214: '唐思齐',
    215: '方亦辰',
    216: '杨舒云',
    217: '宋云帆',
    218: '徐安然',
    219: '邱书言',
    220: '赵清越',
    221: '何以南',
  }),
  ...generateEmployees(demoDepartments.marketing.id, {
    301: '秦初晴',
    302: '郑南星',
    303: '吴嘉树',
    304: '黎晓棠',
    305: '高思远',
    306: '傅青禾',
    307: '卢映雪',
    308: '梁宇航',
    309: '谢云舒',
    310: '田向晨',
    311: '韩知夏',
    312: '邓之遥',
    313: '蒋沐阳',
    314: '任诗雨',
  }),
  ...generateEmployees(demoDepartments.finance.id, {
    401: '冯书宁',
    402: '罗明泽',
    403: '彭清和',
    404: '魏思源',
    405: '戴雨桐',
    406: '孙景文',
    407: '陶云溪',
    408: '夏子衡',
  }),
  ...generateEmployees(demoDepartments.administration.id, {
    501: '朱若兰',
    502: '刘亦宁',
    503: '谭安琪',
    504: '齐远舟',
    505: '王锦书',
    506: '江月白',
    507: '杜晨曦',
  }),
}

// 固定指定一名演示员工，调整名单顺序或部门不会改变首位管理员人选。
export const demoAdminUid = demoEmployees.emp501.uid
