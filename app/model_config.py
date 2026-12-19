from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


# Checkpoints are executable pickle data. Only operator-provisioned files on this list are trusted.
CATALOG = {
    "yolo11n.pt": ("YOLO11n", "General object detection", "#2563eb"),
    "models/AI-Vision-55.pt": ("AI-Vision-55", "LocalSight custom detector", "#059669"),
    "models/circuit-elements-yolo11n.pt": ("Circuit Elements", "Electronic component detection", "#9333ea"),
    "models/yolov8n-oiv7.pt": ("Open Images YOLOv8n", "Open Images object detection", "#c2410c"),
    "yolov8n.pt": ("YOLOv8n", "General object detection", "#be185d"),
}

Mode = Literal["sequential", "parallel", "smart"]
Color = Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{6}$")]
Label = Annotated[str, Field(pattern=r"\S", min_length=1, max_length=100)]


class ModelSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool = False
    confidence: float = Field(default=0.35, gt=0, le=1)
    iou: float = Field(default=0.7, gt=0, le=1)
    interval_ms: int = Field(default=150, ge=50, le=5000)
    priority: int = Field(default=2, ge=1, le=3)
    color: Color


class DisplaySettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    show_boxes: bool = True
    show_confidence: bool = True
    show_models: bool = True
    show_tracking: bool = False
    model_filter: str = Field(default="", max_length=150)
    class_filter: str = Field(default="", max_length=100)
    minimum_confidence: float = Field(default=0, ge=0, le=1)


class InferenceSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Mode = "smart"
    merge_iou: float = Field(default=0.65, gt=0, le=1)
    class_mappings: dict[Label, Label] = Field(
        default_factory=lambda: {"human": "person", "mobile phone": "cell phone", "cellphone": "cell phone"},
        max_length=250,
    )


class Configuration(BaseModel):
    models: dict[str, ModelSettings]
    inference: InferenceSettings = Field(default_factory=InferenceSettings)
    display: DisplaySettings = Field(default_factory=DisplaySettings)


def defaults() -> Configuration:
    return Configuration(models={
        model_id: ModelSettings(
            enabled=index < 2, color=entry[2], priority=3 if index < 2 else 2,
            interval_ms=150 if index < 2 else 350,
        )
        for index, (model_id, entry) in enumerate(CATALOG.items())
    })
