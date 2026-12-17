import { useRef, useState } from 'react'
import { Alert, App, Button, Card, Col, DatePicker, Flex, Form, Input, Row, Select } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import 'dayjs/locale/zh-cn'
import { useLocation, useNavigate } from 'react-router'
import { ApiError, isRequestCanceled, type ExpenseReportDetail } from '@/api/index.ts'
import { useExpenseTypes } from '@/features/expense-types/hooks.ts'
import {
  draftSaveFailure,
  expenseDateRange,
  initialDraftValues,
  prepareDraft,
  serverFormIssues,
  typeChoices,
  type DraftFormValues,
  type FormIssue,
} from '@/features/expense-reports/form-values.ts'
import { useSaveExpenseReport } from '@/features/expense-reports/hooks.ts'

export default function ExpenseReportForm({ report: original }: { report?: ExpenseReportDetail }) {
  const [form] = Form.useForm<DraftFormValues>()
  const [initialValues] = useState(() => initialDraftValues(original))
  const types = useExpenseTypes()
  const save = useSaveExpenseReport(original?.id)
  const submitting = useRef(false)
  const visibleIssues = useRef<FormIssue[]>([])
  const [failure, setFailure] = useState('')
  const { message } = App.useApp()
  const navigate = useNavigate()
  const { search } = useLocation()
  const dateRange = expenseDateRange()
  const today = dayjs(dateRange.max)
  const earliest = dayjs(dateRange.min)
  // 日历自带的「今天」取设备日期，跨时区时改用报销制度规定的北京日期。
  const sameDay = today.isSame(dayjs(), 'day')
  const choices = types.data ?? []
  const cancelPath = original ? `/expense-reports/${original.id}` : '/expense-reports'

  function showIssues(issues: FormIssue[]) {
    form.setFields([...visibleIssues.current.map(({ name }) => ({ name, errors: [] })), ...issues])
    visibleIssues.current = issues
    if (issues.length) form.scrollToField(issues[0].name, { focus: true })
  }

  function handleFinish(values: DraftFormValues) {
    if (submitting.current || !types.data) return
    setFailure('')
    const result = prepareDraft(values, types.data, original)
    showIssues(result.issues ?? [])
    if (result.issues) return
    // 两次 Enter 可以发生在 mutation 触发重新渲染之前。
    submitting.current = true
    const formUrl = window.location.href
    save.mutate(result.input, {
      onSuccess: (saved) => {
        // 浏览器地址可能已经切换，React 却还没卸载旧表单。
        if (window.location.href !== formUrl) return
        void message.success('草稿已保存')
        void navigate(`/expense-reports/${saved.id}${search}`, { replace: true })
      },
      onError: (error) => {
        if (window.location.href !== formUrl || isRequestCanceled(error)) return
        setFailure(draftSaveFailure(error))
        if (error instanceof ApiError && error.fieldErrors?.length) {
          showIssues(serverFormIssues(error.fieldErrors))
          if (error.fieldErrors.some(({ path }) => path.at(-1) === 'expenseTypeId')) {
            // 编辑期间类型可能被停用，保留已填内容并更新可选项。
            void types.refetch()
          }
        }
      },
      onSettled: () => {
        submitting.current = false
      },
    })
  }

  return (
    <Form<DraftFormValues>
      form={form}
      layout="vertical"
      initialValues={initialValues}
      disabled={save.isPending}
      noValidate
      onFinish={handleFinish}
    >
      <Flex vertical gap="middle">
        {types.isError && (
          <Alert
            type="error"
            showIcon
            title="报销类型加载失败"
            description={types.error.message}
            action={
              <Button size="small" loading={types.isFetching} onClick={() => void types.refetch()}>
                重试
              </Button>
            }
          />
        )}
        {types.data && !choices.some((type) => type.enabled) && (
          <Alert type="warning" showIcon title="暂无已启用的报销类型，新增明细前请先启用类型。" />
        )}
        <Form.Item name="reason" label="事由" required style={{ marginBottom: 0 }}>
          <Input placeholder="例如：客户拜访交通费" />
        </Form.Item>
        <Form.List name="items">
          {(fields, { add, remove }, { errors }) => (
            <Flex vertical gap="middle">
              {fields.map(({ key, name }) => {
                const rowId = form.getFieldValue(['items', name, 'id'])
                const originalType = original?.items.find((item) => item.id === rowId)?.expenseType
                return (
                  <Card
                    key={key}
                    size="small"
                    title={`明细 ${name + 1}`}
                    extra={
                      <Button
                        type="text"
                        danger
                        disabled={save.isPending || fields.length <= 1}
                        onClick={() => remove(name)}
                      >
                        移除明细
                      </Button>
                    }
                  >
                    <Form.Item name={[name, 'id']} hidden>
                      <Input />
                    </Form.Item>
                    <Row gutter={16}>
                      <Col xs={24} md={8}>
                        <Form.Item name={[name, 'expenseTypeId']} label="报销类型" required>
                          <Select
                            placeholder="选择类型"
                            loading={types.isFetching}
                            disabled={save.isPending || !types.data}
                            options={typeChoices(choices, originalType)}
                            labelRender={({ label, value }) => {
                              if (label != null) return label
                              const previous = choices.find((type) => type.id === value)
                              return previous ? `${previous.name}（已停用）` : '类型不可用'
                            }}
                          />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item name={[name, 'amountYuan']} label="金额（元）" required>
                          <Input inputMode="decimal" placeholder="0.00" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name={[name, 'incurredOn']}
                          label="费用发生日期"
                          required
                          getValueProps={(value?: string) => ({
                            value: value ? dayjs(value) : null,
                          })}
                          normalize={(date: Dayjs | null) => date?.format('YYYY-MM-DD')}
                        >
                          <DatePicker
                            style={{ width: '100%' }}
                            placeholder="选择日期"
                            minDate={earliest}
                            maxDate={today}
                            showNow={sameDay}
                            presets={
                              sameDay ? undefined : [{ label: '北京时间今天', value: today }]
                            }
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Form.Item
                      name={[name, 'description']}
                      label="说明"
                      style={{ marginBottom: 0 }}
                    >
                      <Input placeholder="选填" />
                    </Form.Item>
                  </Card>
                )
              })}
              <Form.ErrorList errors={errors} />
              <Button
                type="dashed"
                onClick={() => add({})}
                disabled={save.isPending || fields.length >= 20}
              >
                添加明细
              </Button>
            </Flex>
          )}
        </Form.List>
        {failure && <Alert type="error" showIcon title="保存草稿" description={failure} />}
        <Flex gap="small" justify="end">
          <Button onClick={() => void navigate(cancelPath + search)}>取消</Button>
          <Button
            htmlType="submit"
            type="primary"
            loading={save.isPending}
            disabled={save.isPending || !types.data}
          >
            保存草稿
          </Button>
        </Flex>
      </Flex>
    </Form>
  )
}
