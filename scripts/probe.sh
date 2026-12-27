#!/bin/bash
# Temporary: draws one thing at a time and says which one closes the emulator.
start() {
  nohup "$ANDROID_HOME/emulator/emulator" -avd check -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > emulator.log 2>&1 &
  pid=$!
  timeout 300 adb wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'
  adb install -r probe.apk; sleep 5
}
ulimit -c unlimited; sudo sysctl -w kernel.core_pattern=/tmp/core.%e
start
a=com.lukeymorris.glassine.test
for c in none clip vertical four radial bed shine shineround0 shineround ruler faded hp5 can pin roll many; do
  adb shell am force-stop $a; adb shell am start -n $a/probe.Probe --es case $c > /dev/null; sleep 6
  adb exec-out screencap -p > /tmp/s.png 2>/dev/null
  if kill -0 $pid 2>/dev/null && adb get-state >/dev/null 2>&1; then echo "RESULT $c fine $(stat -c %s /tmp/s.png)"; else
    echo "RESULT $c CLOSED THE EMULATOR"; tail -4 emulator.log; ls -la /tmp/core* 2>/dev/null
    for f in /tmp/core*; do [ -f $f ] && [ -z "$traced" ] && which gdb >/dev/null && sudo gdb -batch -ex bt -ex 'x/6i $pc' $(ls $ANDROID_HOME/emulator/qemu/linux-x86_64/qemu-system-x86_64-headless) $f 2>&1 | grep -v "^\[New" | tail -45 && traced=1; done; sudo rm -f /tmp/core*
    start; fi
done
