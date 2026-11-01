// Synthetic Java fixture. Bug: read/modify/write is not atomic.
public class Counter {
    private volatile int count = 0;
    public void increment() { count++; }
    public int get() { return count; }
}
