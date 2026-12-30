#!/bin/zsh
# 用真实的键盘、鼠标、输入法事件驱动测试版（先执行 ./build.sh test）。独立实例，跑完即退出，可并行。
# 用法：test/run.sh <名字> <文档> < 命令，例如
#   printf 'keywin\nkey cmd+down\ntype hello\nsave\n' | test/run.sh demo 某文档.md
# 可用命令见 app/TestBridge.swift
T=${SJ_OUT:-${TMPDIR:-/tmp}/sujian-test}/run-$1; mkdir -p $T; : > $T/log; rm -f $T/cmd
open -n -g --env SJ_TEST=$T --stderr $T/err -a "${0:A:h}/../build/test/素笺.app" "$2"
for i in {1..160}; do grep -q '^shown' $T/log && break; sleep 0.05; done
grep '^shown' $T/log | head -1 | sed "s/^/[$1] /"; { cat; echo pid; } > $T/cmd.tmp; : > $T/log; mv $T/cmd.tmp $T/cmd
for i in {1..${LIMIT:-240}}; do grep -q '^done' $T/log && break; sleep 0.05; done
grep -q '^done' $T/log || echo "[$1] !! 超时未完成"
grep -v '^done\|^pid' $T/log | sed "s/^/[$1] /"
P=$(sed -n 's/^pid //p' $T/log); [[ -n $P ]] && kill $P
exit 0
