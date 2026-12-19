import csv
import subprocess
import time
from threading import Lock

import torch

MIB = 1024 ** 2


class GpuMonitor:
    def __init__(self):
        self._lock = Lock()
        self._sampled_at = float("-inf")
        self._sample = {}

    def system(self) -> dict:
        with self._lock:
            if time.monotonic() - self._sampled_at < 2:
                return self._sample
            sample = dict.fromkeys(("name", "total_mib", "used_mib", "free_mib", "utilization", "temperature"))
            try:
                output = subprocess.check_output(
                    ["nvidia-smi", "--id=0", "--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu",
                     "--format=csv,noheader,nounits"],
                    text=True, timeout=1, stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                row = next(csv.reader(output.splitlines(), skipinitialspace=True))
                sample["name"] = row[0]
                for key, value in zip(tuple(sample)[1:], row[1:]):
                    try:
                        sample[key] = float(value)
                    except ValueError:
                        pass
            except (OSError, subprocess.SubprocessError, StopIteration, IndexError):
                pass
            self._sample = sample
            self._sampled_at = time.monotonic()
            return sample

    def status(self) -> dict:
        sample = dict(self.system())
        cuda = torch.cuda.is_available()
        sample.update(cuda_available=cuda, allocated_mib=None, reserved_mib=None)
        if cuda:
            try:
                sample["name"] = sample["name"] or torch.cuda.get_device_name(0)
                sample["allocated_mib"] = torch.cuda.memory_allocated(0) / MIB
                sample["reserved_mib"] = torch.cuda.memory_reserved(0) / MIB
            except RuntimeError:
                pass
        return sample

    def headroom(self) -> float:
        try:
            return torch.cuda.mem_get_info(0)[0] / MIB if torch.cuda.is_available() else 0
        except RuntimeError:
            return 0


gpu = GpuMonitor()
