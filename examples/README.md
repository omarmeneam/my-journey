# Example campaigns

Small original campaigns that show how My Journey works. How to write your own: [docs/CAMPAIGN_GUIDE.md](../docs/CAMPAIGN_GUIDE.md).

| File | What it shows | PDF | Needs |
|---|---|---|---|
| [demo/campaign.json](demo/campaign.json) | A first tour: knowledge checks and a self-assessed boss task | `demo-learning-skills.pdf` | nothing extra |
| [template/campaign.json](template/campaign.json) | The smallest campaign that can be completed; copy it to start your own | your own | nothing extra |
| [book-based/campaign.json](book-based/campaign.json) | Setup check and automatically graded C# tasks | `demo-console-basics.pdf` | .NET 10 SDK |
| [video-based/campaign.json](video-based/campaign.json) | Required and supplementary YouTube lessons, no book | none | internet |

To import one: Journey OS, **Campaign Editor**, **Import from file…**. Then link the PDF in **Library**, **Choose PDF…**.

## The demo PDFs

The two booklets are in `my-journey-demo.zip` on the [Releases page](https://github.com/omarmeneam/my-journey/releases). To build them yourself:

```powershell
python -m pip install pymupdf
python make_demo_pdfs.py out
```

## Content

The campaign text and booklets are original to this project. The video example refers to lectures from MIT OpenCourseWare by their YouTube ids; the videos belong to their publisher and are not distributed here.

Importing an example adds it to your Library. v0.2.0 has no button to remove a campaign.
