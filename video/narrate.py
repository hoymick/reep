import json, subprocess
from pathlib import Path

def command(*args):
    subprocess.run(args,check=True)

metadata=[]
for index,(route,title,action,*lines) in enumerate(json.loads(Path("scenes.json").read_text())):
    clips=[]
    for part,line in enumerate(lines):
        audio=f"voice-{index}-{part}.wav"
        spoken=line.replace(" BNB"," B N B").replace(" REEP"," Reep").replace("BscScan","B S C Scan").replace("x64","X sixty four")
        command("espeak-ng","-v","en-us+m3","-s","156","-p","41","-w",f"public/{audio}",spoken)
        secs=float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",f"public/{audio}"]))
        clips.append({"audio":audio,"duration":int(secs*24+12),"line":line})
    metadata.append({"route":route,"title":title,"action":action,"parts":clips,"duration":sum(x["duration"] for x in clips)+20})
Path("timing.json").write_text(json.dumps(metadata))
