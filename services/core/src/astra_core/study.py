"""Hand-authored introductory questions; no model-generation claims."""

from .security import CoreError

BANK = {
    "Java": [
        ("Java 的 String 对象是否可变？ A.不可变 B.总可变 C.只有全局可变 D.依赖线程数", "A", "String 的值创建后不可变；拼接通常产生新对象。", "对象与引用", "引用变量可重新赋值不代表对象可变。", "大量循环拼接可比较 StringBuilder。"),
        ("比较两个 String 的内容通常使用？ A.== B.equals C.hashCode 相等 D.锁", "B", "equals 比较语义内容，== 比较引用是否同一对象。", "相等语义", "字符串常量池会让部分 == 示例偶然为真。", "Objects.equals 可以处理 null。"),
        ("HashMap 的普通并发写是否安全？ A.安全 B.仅空表安全 C.不安全 D.JVM 自动串行化", "C", "HashMap 不提供并发写的同步保证，应采用锁或适当并发容器。", "并发容器", "ConcurrentHashMap 的复合检查再写也要采用原子API。", "computeIfAbsent 有明确原子语义与使用限制。"),
        ("try-with-resources 自动关闭要求实现哪个接口？ A.Serializable B.Cloneable C.Runnable D.AutoCloseable", "D", "资源实现 AutoCloseable；作用域退出时按声明逆序关闭。", "资源管理", "close 抛出异常可能成为 suppressed exception。", "优先让资源所有权与作用域一致。"),
        ("volatile 能否保证 i++ 整体原子？ A.不能 B.能 C.仅64位能 D.仅单核能", "A", "i++ 包含读取、加一、写回；volatile 保证可见性但不合并为原子操作。", "Java内存模型", "可见性与原子性是不同性质。", "计数可选 AtomicInteger 或锁，需结合业务不变量。"),
    ],
    "Go": [
        ("Go map 在没有同步时并发读写是否安全？ A.安全 B.不安全 C.只有整数key安全 D.由GC保护", "B", "普通 map 的并发读写需要同步；运行时可能报告并发错误。", "共享内存", "并发只读与并发读写应区分。", "可用 mutex 或结合场景评估 sync.Map。"),
        ("无缓冲 channel 的发送通常何时继续？ A.立即 B.GC后 C.接收方就绪并完成交接 D.程序结束", "C", "无缓冲通道需要发送方与接收方配对，是同步交接。", "通道同步", "没有接收方的发送可能永久阻塞。", "使用 context、超时或关闭协议管理生命周期。"),
        ("defer 多次注册后通常以什么顺序执行？ A.随机 B.先入先出 C.按函数名 D.后入先出", "D", "defer 在函数返回时按后入先出执行，其参数在注册时求值。", "延迟调用", "循环中 defer 的资源会延迟到整个函数结束才释放。", "区分参数捕获值与闭包读取变量的时机。"),
        ("Go 中取消一组请求优先传递什么？ A.context.Context B.全局bool C.裸goroutine ID D.异常", "A", "Context 传递取消、截止时间和请求范围值；被调用方需要检查取消。", "取消传播", "调用 cancel 不会强制杀死 goroutine。", "收到 Done 后释放资源并返回。"),
        ("切片赋值 b := a 通常会？ A.深复制所有元素 B.共享底层数组 C.冻结原切片 D.复制map", "B", "赋值复制切片描述信息，底层数组可能共享；append 是否重新分配取决于容量。", "切片模型", "修改共享范围元素可能影响其他切片。", "独立数据可使用显式 copy 或 slices.Clone。"),
    ],
    "408": [
        ("栈的典型访问次序是？ A.先进先出 B.随机 C.后进先出 D.按地址排序", "C", "入栈在栈顶，出栈也在栈顶，因此最后入栈者先出。", "栈", "队列才是通常的先进先出结构。", "函数调用栈与表达式求值是常见应用。"),
        ("二分查找在有序数组上的最坏时间复杂度？ A.O(n²) B.O(n) C.O(1) D.O(log n)", "D", "每轮把候选范围约减半，k轮后范围为n/2^k，故k约log₂n。", "复杂度推导", "未排序数据不能直接采用二分查找。", "边界使用半开区间可减少越界。"),
        ("操作系统虚拟内存主要为进程提供？ A.地址空间抽象 B.无限物理内存 C.无限磁盘带宽 D.永不缺页", "A", "虚拟地址经页表等机制映射到物理资源，提供隔离和地址空间抽象。", "虚拟内存", "可用虚拟地址大不代表实际内存足够。", "区分TLB未命中与缺页异常。"),
        ("TCP 对应用主要提供？ A.消息边界 B.可靠有序字节流 C.绝不阻塞 D.广播", "B", "TCP 提供面向连接的可靠有序字节流，应用需自行定义消息帧。", "传输层", "一次send不保证对应一次recv。", "长度前缀、分隔符等都是常见 framing 方案。"),
        ("CPU Cache 利用程序的哪类性质？ A.仅随机性 B.仅语法 C.时间和空间局部性 D.仅网络拓扑", "C", "近期访问的数据可能再用，邻近地址也可能很快访问。", "存储层次", "更大缓存并不保证任何程序都更快。", "顺序访问通常比大跨度随机访问更友好。"),
    ],
    "C": [
        ("malloc 失败时返回？ A.0字节数组 B.NULL C.自动重试 D.异常对象", "B", "malloc 失败返回空指针，解引用前必须检查。", "动态内存", "分配大小的乘法也可能溢出。", "可先检查元素数是否超过SIZE_MAX/元素大小。"),
        ("free(p) 后继续解引用 p 属于？ A.总安全 B.自动重分配 C.未定义行为 D.只读安全", "C", "释放后对象生命周期结束，再通过悬空指针访问属于未定义行为。", "对象生命周期", "把一个指针置NULL不会清理其他别名。", "明确资源所有者可降低重复释放风险。"),
        ("单链表已知前驱节点后插入一个节点的指针调整复杂度？ A.O(n²) B.O(n) C.O(log n) D.O(1)", "D", "已有前驱时仅需常数次next指针赋值；查找前驱的成本需另算。", "链表插入", "总操作复杂度不能忽略查找。", "先保存原next再连接新节点，避免丢失后链。"),
        ("含n个元素的数组合法下标通常是？ A.0..n-1 B.1..n C.0..n D.-1..n", "A", "C数组使用从0开始的下标，越界访问没有自动边界保护。", "数组边界", "尾后指针可比较但不可解引用。", "API同时传递长度有助于实施边界检查。"),
        ("递归遍历树需要关注的额外资源是？ A.网络连接 B.调用栈深度 C.数据库锁 D.文件名", "B", "递归深度与树高有关，退化为链的树可能导致深调用栈。", "树遍历", "平衡树和退化树的最坏空间不同。", "可用显式栈实现迭代遍历。"),
    ],
}


def create_questions(topic: str, count: int) -> list[dict]:
    return [dict(zip(("question", "reference_answer", "explanation", "concept", "pitfall", "bonus"), q)) for q in BANK[topic][:count]]


def grade(questions: list[dict], answers: list[str]) -> dict:
    if len(questions) != len(answers):
        raise CoreError("INVALID_PARAMS")
    items = []
    for i, (question, answer) in enumerate(zip(questions, answers)):
        normalized = answer.strip().upper()
        # Accept one selected option, never fuzzy natural-language grading.
        correct = normalized == question["reference_answer"]
        items.append({"index": i, "correct": correct, "answer": answer, "reference_answer": question["reference_answer"], "explanation": question["explanation"]})
    return {"score": sum(item["correct"] for item in items), "total": len(items), "items": items}
